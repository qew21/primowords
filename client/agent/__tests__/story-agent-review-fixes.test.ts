import { runStoryTurn, storyTurnDiagnostics, type StoryAgentDependencies, type StoryTurn } from '../story-agent';
import type { QuestDetail } from '../../types/genshin';

const quest = (): QuestDetail => ({
  id: 10, version: '1.0.0', type: 'AQ', title: { zh: '普通任务', en: 'A quest' },
  description: { zh: '普通介绍', en: 'A description' }, steps: [], dialogue: [],
  stepCount: 0, dialogueCount: 0, wordCount: 0, vocabulary: [], qualityWarnings: [],
});
const params = (question = '请查找「旧蒙德」的资料') => ({
  model: 'test', question, scope: { kind: 'version' as const, through: '1.0.0' },
  access: { archiveAccess: true, accessThroughVersion: '1.0.0' }, anchor: null,
  previous: [] as StoryTurn[], signal: new AbortController().signal,
});
const plan = (keywords = ['旧蒙德'], intent = 'story', usePrevious = false, research = false) => ({
  content: JSON.stringify({ intent, keywords, recent: false, usePrevious, research }),
});
const answer = (sourceIds: string[], status = 'answered', reply = '有本地出处支持的回答') => ({
  content: JSON.stringify({ status, reply: reply + sourceIds.map(id => '[' + id + ']').join(''), sourceIds }),
});
function setup(content = quest()) {
  const requestModel = jest.fn<ReturnType<StoryAgentDependencies['requestModel']>, Parameters<StoryAgentDependencies['requestModel']>>()
    .mockResolvedValue(answer([], 'insufficient'));
  const searchCandidates = jest.fn<ReturnType<StoryAgentDependencies['searchCandidates']>, Parameters<StoryAgentDependencies['searchCandidates']>>()
    .mockResolvedValue({ hits: [{ questId: content.id, version: content.version, titleMatch: false }], totalHits: 1 });
  const invalidateModelCache = jest.fn<Promise<void>, [string]>().mockResolvedValue(undefined);
  const dependencies: StoryAgentDependencies = {
    requestModel, searchCandidates, invalidateModelCache,
    readVersions: async () => [{ version: '1.0.0' }], readQuest: async () => content, lookupTerm: async () => null,
  };
  return { dependencies, requestModel, searchCandidates, invalidateModelCache };
}
const previous = (reply: string): StoryTurn => ({
  question: '给我两个英语例句', reply, scopeKey: 'version:1.0.0', tools: [], requests: [], provider: 'DeepSeek', model: 'test',
});

test('concurrent turns with the same query and quest ID keep evidence, retries and cache usage local to each host', async () => {
  const first = setup({ ...quest(), description: { zh: '旧蒙德的飞鸟', en: '' } });
  const second = setup({ ...quest(), description: { zh: '旧蒙德的高塔', en: '' } });
  first.requestModel.mockResolvedValueOnce(plan()).mockResolvedValueOnce(answer(['d99'])).mockResolvedValueOnce(answer(['d1']));
  second.requestModel.mockResolvedValueOnce(plan()).mockResolvedValueOnce({ ...answer(['d1']), cacheHit: true });

  const [retried, cached] = await Promise.all([
    runStoryTurn(params(), first.dependencies), runStoryTurn(params(), second.dependencies),
  ]);
  expect(retried.sources?.[0]).toMatchObject({ id: 'd1', zh: '旧蒙德的飞鸟' });
  expect(cached.sources?.[0]).toMatchObject({ id: 'd1', zh: '旧蒙德的高塔' });
  expect(retried.requests).toHaveLength(3);
  expect(cached.requests).toHaveLength(2);
  expect(retried.usage).toMatchObject({ localCacheHits: 0, finalAnswerFromCache: false });
  expect(cached.usage).toMatchObject({ localCacheHits: 1, finalAnswerFromCache: true });
  expect(cached.tools.map(tool => tool.name)).not.toContain('model_format_retry');
  expect(JSON.stringify(retried.requests)).not.toContain('旧蒙德的高塔');
  expect(JSON.stringify(cached.requests)).not.toContain('旧蒙德的飞鸟');
});

test('a language follow-up receives the prior answer in both planning and answering, separate from evidence', async () => {
  const { dependencies, requestModel } = setup();
  requestModel.mockResolvedValueOnce(plan([], 'language', true)).mockResolvedValueOnce(answer([], 'answered', 'He walked to the city.'));
  const result = await runStoryTurn({ ...params('把你刚才第二句改成过去时'), previous: [previous('1. I like apples. 2. He walks to the city.')] }, dependencies);
  for (const messages of result.requests) {
    const context = JSON.parse(messages[1].content!);
    expect(context.conversationHistory).toEqual([expect.objectContaining({ reply: '1. I like apples. 2. He walks to the city.', evidence: false })]);
  }
  expect(result.requests[1][0].content).toContain('不是剧情证据');
});

test('history is bounded, excludes failed/out-of-scope turns, and is omitted from an unrelated answer', async () => {
  const { dependencies, requestModel } = setup();
  requestModel.mockResolvedValueOnce(plan([], 'general', false)).mockResolvedValueOnce(answer([]));
  const turns = Array.from({ length: 6 }, (_, index) => previous(`${index}:` + 'a'.repeat(2500)));
  const result = await runStoryTurn({ ...params('你好'), previous: [...turns,
    { ...previous('FAILED_SECRET'), status: 'failed' }, { ...previous('OUT_OF_SCOPE'), scopeKey: 'version:2.0.0' }] }, dependencies);
  const planner = JSON.parse(result.requests[0][1].content!);
  expect(planner.conversationHistory).toHaveLength(4);
  expect(planner.conversationHistory.every((turn: { reply: string; replyTruncated: boolean }) => turn.reply.length === 2000 && turn.replyTruncated)).toBe(true);
  expect(JSON.stringify(result.requests)).not.toContain('FAILED_SECRET');
  expect(JSON.stringify(result.requests)).not.toContain('OUT_OF_SCOPE');
  expect(JSON.parse(result.requests[1][1].content!).conversationHistory).toBeUndefined();
});

test.each(['sceneSummary', 'roleSummary', 'step', 'description', 'seriesTitle', 'chapterNumber', 'parentTitle', 'title'])('a hit in %s reaches both model context and the saved citation', async field => {
  const content = quest();
  const text = '任务提到了旧蒙德的相关资料';
  if (field === 'sceneSummary') content.sceneSummary = text;
  else if (field === 'roleSummary') content.roleSummary = ['普通角色', text];
  else if (field === 'step') content.steps = Array.from({ length: 9 }, (_, index) => ({ id: index, text: { zh: index === 8 ? text : '普通步骤', en: '' } }));
  else Object.assign(content, { [field]: { zh: text, en: '' } });
  const { dependencies, requestModel } = setup(content);
  requestModel.mockResolvedValueOnce(plan()).mockResolvedValueOnce(answer(['d1']));
  const turn = await runStoryTurn(params(), dependencies);
  expect(turn.requests[1][1].content).toContain(text);
  expect(turn.sources?.[0]).toMatchObject({ taskField: { field }, section: 'task' });
  expect([turn.sources?.[0].en, turn.sources?.[0].zh].join(' ')).toContain(text);
});

test('long field evidence keeps a match beyond character 500, including when reopened and followed up', async () => {
  const content = quest();
  content.sceneSummary = '普通介绍。'.repeat(150) + '旧蒙德在此出现。';
  const { dependencies, requestModel } = setup(content);
  requestModel.mockResolvedValueOnce(plan(['旧蒙德'], 'story', false, true)).mockResolvedValueOnce({ tool_calls: [{ id: 'read', type: 'function', function: { name: 'read_dialogue_context', arguments: '{"sourceId":"d1"}' } }] })
    .mockResolvedValueOnce(answer(['d1']));
  const turn = await runStoryTurn(params(), dependencies);
  expect(turn.sources?.[0].en).toContain('旧蒙德在此出现');
  expect(turn.requests[2].at(-1)?.content).toContain('旧蒙德在此出现');
  requestModel.mockResolvedValueOnce(plan(['旧蒙德'], 'story', true)).mockResolvedValueOnce(answer(['d1']));
  const followup = await runStoryTurn({ ...params('这段出自哪里？'), previous: [turn] }, dependencies);
  expect(JSON.parse(followup.requests[1][1].content!).priorPassages[0].task).toMatchObject({ taskField: { field: 'sceneSummary' } });
  expect(followup.sources?.[0].en).toContain('旧蒙德在此出现');
  content.sceneSummary = undefined;
  requestModel.mockResolvedValueOnce(plan(['旧蒙德'], 'story', true));
  content.description.zh = '旧蒙德的新介绍';
  requestModel.mockResolvedValueOnce(answer(['d1']));
  const refreshed = await runStoryTurn({ ...params('再次查看这段出处'), previous: [turn] }, dependencies);
  expect(refreshed.sources?.[0].zh).toContain('旧蒙德的新介绍');
  expect(JSON.parse(refreshed.requests[1][1].content!).priorPassages).toEqual([]);
});

test('missing citations trigger one correction and invalidate the malformed cached response', async () => {
  const content = quest(); content.description.zh = '旧蒙德的资料';
  const { dependencies, requestModel, invalidateModelCache } = setup(content);
  requestModel.mockResolvedValueOnce(plan()).mockResolvedValueOnce({ ...answer([]), cacheStored: true, cacheKey: 'invalid' })
    .mockResolvedValueOnce(answer(['d1']));
  const result = await runStoryTurn(params(), dependencies);
  expect(requestModel).toHaveBeenCalledTimes(3);
  expect(invalidateModelCache).toHaveBeenCalledWith('invalid');
  expect(result.sources).toHaveLength(1);
  expect(result.tools).toContainEqual(expect.objectContaining({ name: 'model_format_retry', status: 'ok' }));
});

test('two answered responses without citations fail instead of completing with canned text', async () => {
  const { dependencies, requestModel } = setup();
  requestModel.mockResolvedValueOnce(plan()).mockResolvedValue(answer([]));
  await expect(runStoryTurn(params(), dependencies)).rejects.toThrow('连续两次未通过校验');
  expect(requestModel).toHaveBeenCalledTimes(3);
});

test('genuine insufficient results without sources remain valid', async () => {
  const { dependencies, requestModel, searchCandidates } = setup();
  searchCandidates.mockResolvedValue({ totalHits: 0, hits: [] });
  requestModel.mockResolvedValueOnce(plan()).mockResolvedValueOnce(answer([], 'insufficient'));
  const turn = await runStoryTurn(params(), dependencies);
  expect(turn.status).toBe('complete');
  expect(requestModel).toHaveBeenCalledTimes(2);
});

test.each([
  { totalHits: 1, hits: [] },
  { totalHits: 0, hits: [{ questId: 10, version: '1.0.0', titleMatch: false }] },
  { totalHits: 2, hits: [{ questId: 10, version: '1.0.0', titleMatch: false }] },
])('rejects inconsistent first-page counts: %j', async page => {
  const { dependencies, requestModel, searchCandidates } = setup();
  searchCandidates.mockResolvedValue(page);
  requestModel.mockResolvedValueOnce(plan());
  let caught: unknown;
  try { await runStoryTurn(params(), dependencies); } catch (error) { caught = error; }
  expect(caught).toBeInstanceOf(Error);
  expect((caught as Error).message).toContain('分页数量不一致');
  expect(storyTurnDiagnostics(caught)?.tools).toContainEqual(expect.objectContaining({ name: 'search_dialogue', status: 'error' }));
  expect(requestModel).toHaveBeenCalledTimes(1);
});

test.each(['same-page', 'cross-page'])('rejects duplicate task IDs in %s results', async mode => {
  const { dependencies, requestModel, searchCandidates } = setup();
  requestModel.mockResolvedValueOnce(plan());
  searchCandidates.mockImplementation(async ({ offset }) => {
    const ids = mode === 'same-page' ? [10, 10] : offset === 0 ? Array.from({ length: 32 }, (_, i) => i + 10) : [10];
    return { totalHits: mode === 'same-page' ? 2 : 33, hits: ids.map(questId => ({ questId, version: '1.0.0', titleMatch: false })) };
  });
  await expect(runStoryTurn(params(), dependencies)).rejects.toThrow('重复任务');
  expect(requestModel).toHaveBeenCalledTimes(1);
});

test.each(['Old Mondstadt', 'Old,\nMondstadt'])('a long dialogue hit remains visible after character 500: %s', async phrase => {
  const content = quest();
  content.dialogue = [{ id: 'line-1', talkId: 1, role: { en: 'Witness', zh: '见证者' }, fallbackRole: '',
    text: { en: 'An ordinary sentence. '.repeat(40) + phrase + ' was sealed.', zh: '' } }];
  const { dependencies, requestModel } = setup(content);
  requestModel.mockResolvedValueOnce(plan(['Old Mondstadt'])).mockResolvedValueOnce(answer(['d1'], 'answered', 'The dialogue says the city was sealed.'));
  const result = await runStoryTurn(params('What happened to Old Mondstadt?'), dependencies);
  expect(result.requests[1][1].content).toContain(JSON.stringify(phrase).slice(1, -1));
  expect(result.sources?.[0].en).toContain(phrase + ' was sealed');
});

test('valid full pages and a short final page still complete normally', async () => {
  const content = quest(); content.description.zh = '旧蒙德的资料';
  const { dependencies, requestModel, searchCandidates } = setup(content);
  searchCandidates.mockImplementation(async ({ offset }) => ({
    totalHits: 33, hits: Array.from({ length: offset ? 1 : 32 }, (_, i) => ({ questId: offset + i + 10, version: '1.0.0', titleMatch: false })),
  }));
  dependencies.readQuest = async id => ({ ...content, id });
  requestModel.mockResolvedValueOnce(plan()).mockResolvedValueOnce(answer(['d1']));
  const result = await runStoryTurn(params(), dependencies);
  expect(result.status).toBe('complete');
  expect(searchCandidates.mock.calls.map(([options]) => options.offset)).toEqual([0, 32]);
});

test('an empty subsequent page cannot conceal remaining hits', async () => {
  const { dependencies, requestModel, searchCandidates } = setup();
  searchCandidates.mockImplementation(async ({ offset }) => ({
    totalHits: 33, hits: offset ? [] : Array.from({ length: 32 }, (_, i) => ({ questId: i + 10, version: '1.0.0', titleMatch: false })),
  }));
  requestModel.mockResolvedValueOnce(plan());
  await expect(runStoryTurn(params(), dependencies)).rejects.toThrow('分页数量不一致');
  expect(requestModel).toHaveBeenCalledTimes(1);
});
