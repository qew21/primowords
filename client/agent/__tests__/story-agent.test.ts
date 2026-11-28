import { createFailedStoryTurn, isStoryTurnComplete, runStoryTurn as runTurn, storyTurnDiagnostics, type StoryAgentDependencies, type StorySearchOptions, type StorySearchPage, type StoryTurn } from '../story-agent';
import type { QuestDetail } from '../../types/genshin';

const dependencies = {
  requestModel: jest.fn<ReturnType<StoryAgentDependencies['requestModel']>, Parameters<StoryAgentDependencies['requestModel']>>(),
  readVersions: jest.fn<ReturnType<StoryAgentDependencies['readVersions']>, Parameters<StoryAgentDependencies['readVersions']>>(),
  readQuest: jest.fn<ReturnType<StoryAgentDependencies['readQuest']>, Parameters<StoryAgentDependencies['readQuest']>>(),
  lookupTerm: jest.fn<ReturnType<StoryAgentDependencies['lookupTerm']>, Parameters<StoryAgentDependencies['lookupTerm']>>(),
  searchCandidates: jest.fn<ReturnType<StoryAgentDependencies['searchCandidates']>, Parameters<StoryAgentDependencies['searchCandidates']>>(),
};
const { requestModel: request, searchCandidates: search, readVersions, readQuest, lookupTerm } = dependencies;
const runStoryTurn = (params: Parameters<typeof runTurn>[0]) => runTurn(params, dependencies);

const detail = (id: number, version: string, title: string, lines: [string, string][]): QuestDetail => ({
  id, version, type: 'AQ', title: { zh: title, en: title }, description: { en: '', zh: '' }, steps: [],
  stepCount: 0, dialogueCount: lines.length, wordCount: 0, vocabulary: [], qualityWarnings: [],
  dialogue: lines.map(([zh, en], index) => ({
    id: id + '-' + index, talkId: 1, dialogId: id * 100 + index, role: { zh: '见证者', en: 'Witness' },
    fallbackRole: '', text: { zh, en },
  })),
});
const early = detail(11, '5.3.0', '早期事件', [['若娜瓦出现了。', 'Ronova appeared.']]);
const later = detail(12, '7.1.0', '后续任务', [
  ['有人转述若娜瓦在至冬被击败。', 'Someone said Ronova was defeated.'],
  ['另一个人猜想她的报复与异象有关。', 'Someone else suspected the anomaly was related.'],
]);
const parameters = () => ({
  access: { archiveAccess: true, accessThroughVersion: '7.2.0' }, model: 'test', question: '若娜瓦后来怎样了',
  previous: [] as StoryTurn[], signal: new AbortController().signal,
  scope: { kind: 'version' as const, through: '7.2.0' }, anchor: null,
});
const plan = (keywords: string[], fields = {}) => ({
  content: JSON.stringify({ intent: 'story', keywords, recent: false, usePrevious: false, ...fields }),
});
const answer = (sourceIds: string[], reply = '任务里的角色转述了事件。', status = 'answered') => ({
  content: JSON.stringify({ status, reply, sourceIds }),
});
const tool = (name: string, args: object) => ({
  tool_calls: [{ id: 'one', type: 'function', function: { name, arguments: JSON.stringify(args) } }],
});

function page(quests: QuestDetail[], totalHits = quests.length, offset = 0, limit = 32): StorySearchPage {
  return { hits: quests.slice(offset, offset + limit).map(quest => ({ questId: quest.id, version: quest.version, titleMatch: false })), totalHits };
}

function searchEveryTerm(quests: QuestDetail[]) {
  search.mockImplementation(async ({ offset, limit }: StorySearchOptions) => page(quests, quests.length, offset, limit));
}

beforeEach(() => {
  jest.resetAllMocks();
  readVersions.mockResolvedValue(['7.2.0', '7.1.0', '5.3.0'].map(version => ({ version, date: '', addedCount: 1, questCount: 1 })));
  lookupTerm.mockImplementation(async term => term === '若娜瓦'
    ? { id: 'ronova', zh: '若娜瓦', en: 'Ronova', ja: null, notesZh: '不可发送的词条说明' } : null);
  readQuest.mockImplementation(async id => [early, later].find(quest => quest.id === id) ?? null);
  search.mockResolvedValue({ hits: [], totalHits: 0 });
});

test('forces local search before answering and ranks independent hits ahead of model keyword order', async () => {
  request.mockResolvedValueOnce(plan(['死之执政'])).mockResolvedValueOnce(answer(['d1', 'd2', 'd3']));
  searchEveryTerm([early, later]);
  const result = await runStoryTurn(parameters());
  expect(search.mock.calls.map(([options]) => options.keyword)).toEqual(['若娜瓦', '死之执政', 'ronova']);
  expect(search.mock.calls[0][0]).toMatchObject({ versions: ['7.2.0', '7.1.0', '5.3.0'], offset: 0, limit: 32, recent: true });
  expect(result.sources?.map(source => source.questId)).toEqual([12, 12, 11]);
  expect(result.tools.map(trace => trace.name)).toEqual(['plan_search', 'search_dialogue']);
  expect(result.requests[1][1].content).toContain('她的报复与异象有关');
  expect(JSON.stringify(result.requests)).not.toContain('不可发送的词条说明');
  expect(request.mock.calls[0][0]).toMatchObject({ thinking: { type: 'disabled' } });
  expect(request.mock.calls[1][0]).toMatchObject({ thinking: { type: 'disabled' }, tool_choice: 'auto' });
});

test('paginates broad local hits, merges cross-keyword candidates, then expands the selected task context', async () => {
  const target = detail(10113, '≤1.4.0', '若你困于无风之地', [
    ['蒙德曾由风神巴巴托斯庇护。', 'Mondstadt is associated with Barbatos.'],
    ['旧蒙德曾被暴君迭卡拉庇安统治。', 'Old Mondstadt was ruled by the tyrant Decarabian.'],
  ]);
  const generic = Array.from({ length: 67 }, (_, index) => detail(index + 1, '≤1.4.0', `普通任务 ${index + 1}`, []));
  const mondstadtHits = [...generic.slice(0, 67), target];
  const barbatosHits = [...generic.slice(0, 11), target];
  readVersions.mockResolvedValue([{ version: '≤1.4.0', date: '', addedCount: 445, questCount: 445 }]);
  readQuest.mockImplementation(async id => id === target.id ? target : generic.find(quest => quest.id === id) ?? null);
  search.mockImplementation(async ({ keyword, offset, limit }: StorySearchOptions) => {
    const result = keyword.toLocaleLowerCase() === 'mondstadt' ? mondstadtHits
      : keyword.toLocaleLowerCase() === 'barbatos' ? barbatosHits : [];
    return page(result, result.length, offset, limit);
  });
  request.mockResolvedValueOnce(plan(['Mondstadt', 'Barbatos'])).mockResolvedValueOnce(answer(['d2'], '旧蒙德由迭卡拉庇安统治，温迪当时还不是风神。'));

  const result = await runStoryTurn({ ...parameters(), question: '介绍一下蒙德的历史', scope: { kind: 'version', through: '≤1.4.0' } });
  const searchOptions = search.mock.calls.map(([options]) => options);
  expect(searchOptions.filter(options => options.keyword === 'mondstadt').map(options => options.offset)).toEqual([0, 32, 64]);
  const retrieval = JSON.parse(result.tools[1].output);
  expect(retrieval).toMatchObject({ recall: { candidateSelection: {
    detailLimit: 48,
    reservedLanes: expect.arrayContaining([expect.objectContaining({ keyword: 'barbatos', totalHits: 12 })]),
  } } });
  expect(result.tools[1].output).toContain('10113');
  expect(result.requests[1][1].content).toContain('旧蒙德曾被暴君迭卡拉庇安统治');
  expect(result.sources).toEqual([expect.objectContaining({ questId: 10113, title: '若你困于无风之地' })]);
  expect(result.reply).toContain('迭卡拉庇安');
});

test('rechecks every planned term inside each selected task, not only the keyword that found it', async () => {
  const quest = detail(20, '7.1.0', '历史片段', [['前置信息', 'A witness is speaking.'], ['核心事实', 'Barbatos is not always a god.']]);
  readQuest.mockResolvedValue(quest);
  search.mockImplementation(async ({ keyword }: StorySearchOptions) => keyword === 'mondstadt'
    ? page([quest]) : page([]));
  request.mockResolvedValueOnce(plan(['Mondstadt', 'Barbatos'])).mockResolvedValueOnce(answer(['d1'], '核心事实已找到。'));
  const result = await runStoryTurn(parameters());
  expect(result.requests[1][1].content).toContain('Barbatos is not always a god');
  expect(result.sources?.[0].itemId).toBe('20-1');
});

test('expands a local passage and sends the actual tool result back to the model', async () => {
  const extra = detail(21, '7.1.0', '较长对白', [
    ['开场', 'opening'], ['甲', 'A'], ['乙', 'B'], ['丙', 'C'],
    ['消息提到若娜瓦。', 'The message mentioned Ronova.'], ['丁', 'D'], ['关键的结尾', 'end'], ['收场', 'closing'],
  ]);
  readQuest.mockResolvedValue(extra);
  searchEveryTerm([extra]);
  request.mockResolvedValueOnce(plan(['若娜瓦'])).mockResolvedValueOnce(tool('read_dialogue_context', { sourceId: 'd1' })).mockResolvedValueOnce(answer(['d1']));
  const result = await runStoryTurn(parameters());
  expect(result.requests[1][1].content).not.toContain('开场');
  expect(result.requests[2].at(-1)).toMatchObject({ role: 'tool', tool_call_id: 'one' });
  expect(result.requests[2].at(-1)?.content).toContain('开场');
  expect(readQuest).toHaveBeenCalledWith(extra.id);
});

test('retains task title and description matches without requiring a dialogue ID', async () => {
  const quest = { ...detail(20, '7.1.0', '异象', []), description: { en: 'An anomaly appears.', zh: '异象出现。' } };
  readQuest.mockResolvedValue(quest);
  searchEveryTerm([quest]);
  request.mockResolvedValueOnce(plan(['异象'])).mockResolvedValueOnce(answer(['d1']));
  const result = await runStoryTurn({ ...parameters(), question: '关于《异象》任务' });
  expect(result.sources?.[0]).toMatchObject({ questId: 20, section: 'task', itemId: '', zh: '异象出现。' });
});

test('carries verified sources into a follow-up without carrying older model claims or unrelated conversations', async () => {
  request.mockResolvedValueOnce(plan(['若娜瓦'])).mockResolvedValueOnce(answer(['d1']));
  searchEveryTerm([later]);
  const prior = await runStoryTurn(parameters());
  const previous = [
    { ...prior, scopeKey: 'version:5.3.0', question: '范围外的问题', reply: '不应发送的回答' },
    { ...prior, reply: '不应把旧答案当作资料' },
  ];
  request.mockResolvedValueOnce(plan([], { usePrevious: true })).mockResolvedValueOnce(answer(['d1']));
  const result = await runStoryTurn({ ...parameters(), question: '那句是谁说的？', previous });
  expect(result.sources?.[0].questId).toBe(12);
  expect(JSON.stringify(result.requests)).toContain('有人转述若娜瓦');
  expect(JSON.stringify(result.requests)).not.toContain('不应');
  expect(JSON.stringify(result.requests)).not.toContain('范围外的问题');
});

test('failed turns retain a retryable error and never enter later conversation context', async () => {
  const failed = createFailedStoryTurn({
    id: 'failed-1', question: '不要把失败答案当成证据', scope: { kind: 'version', through: '7.2.0' }, anchor: null,
    error: '本地索引损坏', model: 'test-model', createdAt: 1_795_000_000_000,
    diagnostics: { tools: [{ name: 'search_dialogue', status: 'error', input: '{}', output: '{"error":"index"}' }], requests: [] },
  });
  expect(failed).toMatchObject({ status: 'failed', reply: '', error: '本地索引损坏', id: 'failed-1', createdAt: 1_795_000_000_000 });
  expect(isStoryTurnComplete(failed)).toBe(false);

  request.mockResolvedValueOnce(plan([], { usePrevious: true })).mockResolvedValueOnce(answer([], '目前没有足够的本地出处。', 'insufficient'));
  await runStoryTurn({ ...parameters(), question: '那后来呢？', previous: [failed] });

  expect(JSON.stringify(request.mock.calls[0][0].messages)).not.toContain('不要把失败答案当成证据');
});

test('keeps spoiler limits even if the local search adapter returns an unexpected hit', async () => {
  request.mockResolvedValueOnce(plan(['若娜瓦']));
  search.mockResolvedValueOnce({ hits: [{ questId: later.id, version: later.version, titleMatch: false }], totalHits: 1 });
  await expect(runStoryTurn({ ...parameters(), scope: { kind: 'version', through: '5.3.0' } })).rejects.toThrow('范围外');
  expect(search.mock.calls[0][0].versions).toEqual(['5.3.0']);
  expect(request).toHaveBeenCalledTimes(1);
});

test('an ambiguous common word is matched on token boundaries and unsupported claims are discarded', async () => {
  const common = detail(31, '7.1.0', '玩游戏', [['假装地板是岩浆。', 'Pretend the floor is lava.']]);
  const other = detail(32, '7.1.0', '无关人物', [['有人说话。', 'Delavati was talking.']]);
  searchEveryTerm([other, common]);
  readQuest.mockImplementation(async id => [other, common].find(quest => quest.id === id) ?? null);
  request.mockResolvedValueOnce(plan(['lava'])).mockResolvedValueOnce(answer([], 'Lava 是个神秘角色。'));
  const result = await runStoryTurn({ ...parameters(), question: '「Lava」在剧情里指什么？' });
  expect(result.reply).toContain('还没有能确认答案的出处');
  expect(JSON.stringify(result.requests)).toContain('Pretend the floor is lava');
  expect(JSON.stringify(result.requests)).not.toContain('Delavati');
});

test('a failed local index is visible and cannot turn into a no-results answer', async () => {
  request.mockResolvedValueOnce(plan(['若娜瓦'])).mockResolvedValueOnce(tool('search_dialogue', { queries: ['别名'] }));
  search.mockImplementation(async ({ keyword }: StorySearchOptions) => {
    if (keyword === '别名') throw new Error('本地任务索引损坏');
    return { hits: [], totalHits: 0 };
  });
  await expect(runStoryTurn(parameters())).rejects.toThrow('本地任务索引损坏');
});

test('rejects invented references', async () => {
  request.mockResolvedValueOnce(plan(['若娜瓦'])).mockResolvedValueOnce(answer(['made-up']));
  await expect(runStoryTurn(parameters())).rejects.toThrow('校验引用');
});

test('maps an exact local dialogue ID back to the current citation object', async () => {
  searchEveryTerm([later]);
  request.mockResolvedValueOnce(plan(['若娜瓦'])).mockImplementationOnce(async body => {
    const userMessage = body.messages.find(message => message.role === 'user' && typeof message.content === 'string');
    const context = JSON.parse(userMessage?.content ?? '{}');
    const source = context.initial.passages.flatMap((passage: { lines?: Array<{ questId: number; dialogId: number }> }) => passage.lines ?? [])
      .find((line: { questId: number }) => line.questId === later.id);
    expect(source).toBeDefined();
    return answer([source.dialogId]);
  });

  const result = await runStoryTurn(parameters());
  expect(result.sources).toEqual([expect.objectContaining({ questId: later.id, dialogId: expect.any(Number) })]);
});

test('records invalid model citation IDs alongside the available local IDs', async () => {
  searchEveryTerm([later]);
  request.mockResolvedValueOnce(plan(['若娜瓦'])).mockResolvedValueOnce(answer(['made-up']));
  let caught: unknown;
  try {
    await runStoryTurn(parameters());
  } catch (error) {
    caught = error;
  }

  expect(caught).toBeInstanceOf(Error);
  const diagnostics = storyTurnDiagnostics(caught);
  const citationTrace = diagnostics?.tools.find(trace => trace.name === 'validate_citations');
  expect(citationTrace?.status).toBe('error');
  expect(citationTrace?.input).toContain('made-up');
  expect(citationTrace?.input).toContain('dialogId');
});
