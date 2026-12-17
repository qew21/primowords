import { createFailedStoryTurn, formatStoryTurnCacheStatus, formatStoryTurnUsage, isStoryTurnComplete, normalizeStoryModelUsage, runStoryTurn as runTurn, storyTurnDiagnostics, type StoryAgentDependencies, type StorySearchOptions, type StorySearchPage, type StoryTurn } from '../story-agent';
import type { QuestDetail } from '../../types/genshin';
import { storyReplyLanguage } from '../story-language';
import { explicitlyNamedQuest, literalStoryKeywords, storyCitationText } from '../story-retrieval';

const dependencies = {
  requestModel: jest.fn<ReturnType<StoryAgentDependencies['requestModel']>, Parameters<StoryAgentDependencies['requestModel']>>(),
  readVersions: jest.fn<ReturnType<StoryAgentDependencies['readVersions']>, Parameters<StoryAgentDependencies['readVersions']>>(),
  readQuest: jest.fn<ReturnType<StoryAgentDependencies['readQuest']>, Parameters<StoryAgentDependencies['readQuest']>>(),
  lookupTerm: jest.fn<ReturnType<StoryAgentDependencies['lookupTerm']>, Parameters<StoryAgentDependencies['lookupTerm']>>(),
  searchCandidates: jest.fn<ReturnType<StoryAgentDependencies['searchCandidates']>, Parameters<StoryAgentDependencies['searchCandidates']>>(),
  invalidateModelCache: jest.fn<Promise<void>, [string]>(),
};
const { requestModel: request, searchCandidates: search, readVersions, readQuest, lookupTerm, invalidateModelCache } = dependencies;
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
  content: JSON.stringify({ status, reply: reply + sourceIds.filter(id => /^d\d+$/.test(id)).map(id => '[' + id + ']').join(''), sourceIds }),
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
  expect(request.mock.calls[1][0]).toMatchObject({ thinking: { type: 'disabled' } });
  expect(request.mock.calls[1][0].tools).toBeUndefined();
  expect(request.mock.calls.every(([body]) => Boolean(body.response_format))).toBe(true);
});

test.each([
  ['Who is 温迪?', 'en'],
  ['give it a try 怎么用？', 'zh'],
  ['What happened in 《逃亡》?', 'en'],
  ['What happened to Venti? Answer in Chinese.', 'zh'],
  ['请用英语回答，温迪是谁？', 'en'],
  ['Translate “The wind is rising.” into Chinese.', 'zh'],
])('chooses the response language for %s', (question, language) => {
  expect(storyReplyLanguage(question)).toBe(language);
});

test('publishes local tool results before composing in English with official English source labels', async () => {
  const quest = { ...later, title: { zh: '后续任务', en: 'The Aftermath' } };
  readQuest.mockImplementation(async () => quest);
  searchEveryTerm([quest]);
  const events: Array<{ requests: number; tools: string[] }> = [];
  request.mockResolvedValueOnce(plan(['Ronova']))
    .mockImplementationOnce(async body => {
      expect(events.at(-1)).toEqual({ requests: 2, tools: ['plan_search', 'search_dialogue'] });
      expect(body.messages[0].content).toContain('natural English');
      expect(JSON.parse(body.messages[1].content!).initial.passages[0].lines[0].title).toBe('The Aftermath');
      return answer(['d1'], 'A witness said Ronova was defeated.');
    });
  const result = await runStoryTurn({ ...parameters(), question: 'What happened to Ronova?',
    onProgress: value => events.push({ requests: value.requests.length, tools: value.tools.map(tool => tool.name) }),
  });
  expect(result).toMatchObject({ language: 'en', reply: 'A witness said Ronova was defeated.[1]',
    sources: [expect.objectContaining({ title: 'The Aftermath', speaker: 'Witness' })] });
});

test('matches each outer quote pair while preserving punctuation inside a quest title', () => {
  const title = { zh: '「蒙德最强战力」之争', en: 'Who Is the Strongest?' };
  const question = '《「蒙德最强战力」之争》中谁给可莉写了“生存守则”？';
  expect(explicitlyNamedQuest(question, title)).toBe(true);
  expect(explicitlyNamedQuest(question, { zh: '「蒙德最强战力', en: 'Other' })).toBe(false);
  expect(literalStoryKeywords(question).terms).toEqual(['蒙德最强战力 之争', '生存守则']);
  expect(literalStoryKeywords('Explain “one” and 「two」 and 《three」.').terms).toEqual(['one', 'two']);
});

test('recognizes a quoted quest title with English punctuation inside the quotation marks', () => {
  const title = { en: 'Wind-Riding Knight', zh: '随风而来的骑士' };
  expect(explicitlyNamedQuest('In “Wind–Riding Knight,” who greets the Traveler?', title)).toBe(true);
  expect(explicitlyNamedQuest('What does “Knight,” mean in English?', title)).toBe(false);
});

test('preserves the end of a bounded named quest when repeated branches inflate the raw dialogue count', async () => {
  const quest = detail(23, '7.1.0', '夜间会面', Array.from({ length: 96 }, (_, index) =>
    index === 94 ? ['等到打烊后，我们在这里会合。', 'Meet me here after closing.']
      : ['酒馆里坐满了客人。', 'The tavern is crowded.']));
  quest.dialogue.forEach((line, index) => { line.talkId = Math.floor(index / 12); });
  readQuest.mockResolvedValue(quest);
  request.mockResolvedValueOnce(plan(['酒馆']))
    .mockImplementationOnce(async ({ messages }) => {
      const { namedTasks } = JSON.parse(messages[1].content!);
      expect(namedTasks[0].passages).toHaveLength(2);
      const excerpt = namedTasks[0].passages.find((source: { zh: string }) => source.zh.includes('打烊后'));
      return answer([excerpt.id], '他们打烊后见面。');
    });
  const result = await runTurn({ ...parameters(), question: '《夜间会面》里什么时候再见？' },
    { ...dependencies, readQuestSummaries: async () => [quest] });
  expect(result.reply).toContain('他们打烊后见面。');
  expect(search).not.toHaveBeenCalled();
});

test('formats game tokens like the reader in new, recalled and previously saved sources', async () => {
  const zh = '#这是你{MATEAVATAR#SEXPRO[INFO_MALE_PRONOUN_BROTHER|INFO_FEMALE_PRONOUN_SISTER]}的信。';
  const en = '#A letter from your brother.';
  const quest = detail(23, '7.1.0', '夜间会面', [[zh, en], ['再见。', 'Bye.']]);
  readQuest.mockResolvedValue(quest);
  request.mockResolvedValueOnce(plan(['会面'])).mockResolvedValueOnce(answer(['d2']));
  const prior = await runTurn({ ...parameters(), question: '《夜间会面》讲了什么？' },
    { ...dependencies, readQuestSummaries: async () => [quest] });
  expect(prior.sources![0].zh).toContain('见证者：这是你哥哥的信。');
  expect(prior.sources![0].en).toContain('Witness: A letter from your brother.');
  expect(JSON.stringify(prior.requests)).not.toContain('SEXPRO');
  expect(storyCitationText('见证者：' + zh + '\n见证者：再见。', 'zh')).toBe(prior.sources![0].zh);
  expect(storyCitationText('Witness: ' + en + '\nWitness: Bye.', 'en')).toBe(prior.sources![0].en);
  request.mockResolvedValueOnce(plan([], { usePrevious: true })).mockResolvedValueOnce(answer(['d1'], 'A letter.'));
  const followup = await runStoryTurn({ ...parameters(), question: 'Explain “letter” in that line.', previous: [prior] });
  expect(search).not.toHaveBeenCalled();
  expect(followup.sources![0].en).toContain('Witness: A letter from your brother.');
  request.mockResolvedValueOnce(plan([], { usePrevious: true })).mockResolvedValueOnce(answer(['d1'], 'A letter.'));
  await runStoryTurn({ ...parameters(), question: 'Does the letter mention an “anomaly”?', previous: [prior] });
  expect(search).toHaveBeenCalled();
});

test('follow-ups reread the whole cited exchange, and the context tool expands from both ends', async () => {
  const quest = detail(23, '7.1.0', '夜间会面', Array.from({ length: 14 }, (_, i) => ['对白' + i, 'Line ' + i]));
  quest.dialogue[13].talkId = 2;
  readQuest.mockResolvedValue(quest);
  request.mockResolvedValueOnce(plan(['会面'])).mockResolvedValueOnce(answer(['d2']));
  const prior = await runTurn({ ...parameters(), question: '《夜间会面》讲了什么？' },
    { ...dependencies, readQuestSummaries: async () => [quest] });
  const source = prior.sources![0];
  expect(source).toMatchObject({ itemId: '23-0', endItemId: '23-11' });
  source.en = 'UNVERIFIED_HISTORY';
  request.mockResolvedValueOnce(plan([], { usePrevious: true, research: true }))
    .mockResolvedValueOnce(tool('read_dialogue_context', { sourceId: 'd1' }))
    .mockResolvedValueOnce(answer(['d1'], 'The original line.'));
  const result = await runStoryTurn({ ...parameters(), question: 'What was the exact line?', previous: [prior] });
  const { priorPassages, researchResults } = JSON.parse(result.requests.at(-1)![1].content!);
  expect(priorPassages[0].lines).toHaveLength(1);
  expect(priorPassages[0].lines[0].en).toContain('Line 11');
  expect(priorPassages[0].lines[0].en).not.toContain('Line 12');
  expect(researchResults[0].result.lines).toEqual([priorPassages[0].lines[0], expect.objectContaining({ en: 'Line 12' })]);
  expect(JSON.stringify(result.requests)).not.toMatch(/UNVERIFIED_HISTORY|Line 13/);
  expect(result.sources![0].en).toContain('Line 11');
  expect(result.sources![0].endItemId).toBe('23-11');
});

test.each(['missing', '23-9', '23-10', '23-12'])('re-searches after stale, cross-talk, or unbounded excerpt ends (%s)', async endItemId => {
  const quest = detail(23, '7.1.0', '夜间会面', Array.from({ length: 13 }, (_, i) => ['对白' + i, 'Line ' + i]));
  quest.dialogue[9].talkId = 2;
  readQuest.mockResolvedValue(quest);
  request.mockResolvedValueOnce(plan(['会面'])).mockResolvedValueOnce(answer(['d2']));
  const prior = await runTurn({ ...parameters(), question: '《夜间会面》讲了什么？' },
    { ...dependencies, readQuestSummaries: async () => [quest] });
  prior.sources![0].endItemId = endItemId;
  prior.sources![0].zh = 'STALE_TEXT';
  searchEveryTerm([quest]);
  request.mockResolvedValueOnce(plan(['对白'], { usePrevious: true })).mockResolvedValueOnce(answer(['d1']));
  const turn = await runStoryTurn({ ...parameters(), question: '原句是什么？', previous: [prior] });
  expect(search).toHaveBeenCalled();
  expect(JSON.parse(turn.requests[1][1].content!)).toMatchObject({ priorPassages: [], staleReferences: 1 });
  expect(JSON.stringify(turn.requests)).not.toContain('STALE_TEXT');
  expect(turn.sources![0].zh).toContain('对白');
});

test('an explicit standalone practice question is presented without searching the game', async () => {
  request.mockResolvedValueOnce(plan(['give me a hand'], { intent: 'language', practiceEnglish: true }))
    .mockResolvedValueOnce({ content: JSON.stringify({ status: 'answered', reply: 'Use it to ask for help.' }) })
    .mockResolvedValueOnce({ content: JSON.stringify({ status: 'answered', reply: 'Use it to ask for help.',
      exercise: { prompt: 'Ask a friend to help you carry two boxes.' } }) });
  const result = await runStoryTurn({ ...parameters(), question: 'Teach me “give me a hand” and give me one practice question.' });
  expect(search).not.toHaveBeenCalled();
  expect(result.reply).toContain('Quick practice\nAsk a friend to help you carry two boxes.');
  expect(request).toHaveBeenCalledTimes(3);
});

test.each([
  '请解释 give it a try，不要给我练习题。',
  '只解释词义，别给我出一道题。',
  '讲讲 give it a try，这次不用布置跟练题。',
  'Explain “give it a try”, no practice question please.',
  'Explain it without a follow-up exercise.',
  'Please don’t give me any practice questions.',
])('an explicit opt-out suppresses both saved translation exercises and quick practice: %s', async question => {
  request.mockResolvedValueOnce(plan([], { intent: 'language' }))
    .mockResolvedValueOnce(answer([], 'It means to try something.'));
  const result = await runStoryTurn({ ...parameters(), question, memory: { enabled: true,
    entries: [{ id: 'english', kind: 'english', entityId: null, text: '每次给我一道英译中练习。' }] } });
  const [system, user] = result.requests[1];
  expect(system.content).toMatch(/不要出题|Do not add an exercise/u);
  expect(JSON.parse(user.content!)).not.toHaveProperty('translationExercise');
  expect(JSON.parse(user.content!)).not.toHaveProperty('quickPractice');
  expect(result.reply).toBe('It means to try something.');
  expect(request).toHaveBeenCalledTimes(2);
});

test.each([
  '我不明白这个词，给我一道练习题。',
  '不要告诉我答案，给我一道跟练题。',
  '别忘了给我练习题。',
  "I don't understand. Give me a practice question.",
  'Explain “no practice questions” and give me one practice question.',
])('other negations do not cancel an explicit exercise: %s', async question => {
  request.mockResolvedValueOnce(plan([], { intent: 'language' })).mockResolvedValueOnce({
    content: JSON.stringify({ status: 'answered', reply: 'It means to try something.',
      exercise: { prompt: 'How would you use it with a friend?' } }),
  });
  const result = await runStoryTurn({ ...parameters(), question });
  expect(JSON.parse(result.requests[1][1].content!).quickPractice).toBe(true);
  expect(result.reply).toContain('How would you use it with a friend?');
});

test('normalizes DeepSeek input, output, and prompt-cache token usage', () => {
  expect(normalizeStoryModelUsage({
    prompt_tokens: 800, completion_tokens: 100, total_tokens: 900,
    prompt_cache_hit_tokens: 500, prompt_tokens_details: { cached_tokens: 500 },
  })).toEqual({ inputTokens: 800, outputTokens: 100, cacheHitInputTokens: 500 });
  expect(normalizeStoryModelUsage({ prompt_tokens: 50, completion_tokens: 2, prompt_tokens_details: { cached_tokens: 10 } }))
    .toEqual({ inputTokens: 50, outputTokens: 2, cacheHitInputTokens: 10 });
  expect(normalizeStoryModelUsage({ prompt_tokens: 20, completion_tokens: 2, prompt_cache_hit_tokens: 30 })).toBeUndefined();
});

test('aggregates usage across model calls and keeps provider cache hits inside input totals', async () => {
  request.mockResolvedValueOnce({ ...plan(['若娜瓦']), usage: { inputTokens: 100, outputTokens: 8, cacheHitInputTokens: 40 } })
    .mockResolvedValueOnce({ ...answer(['d1']), usage: { inputTokens: 60, outputTokens: 14, cacheHitInputTokens: 20 } });
  searchEveryTerm([later]);

  const result = await runStoryTurn(parameters());

  expect(result.usage).toEqual({
    inputTokens: 160, outputTokens: 22, cacheHitInputTokens: 60,
    reportedRequests: 2, unreportedRequests: 0, localCacheHits: 0, deduplicatedRequests: 0, finalAnswerFromCache: false,
  });
  expect(formatStoryTurnUsage(result.usage)).toContain('输入 160（含服务商缓存命中 60） · 输出 22 · 合计 182');
});

test('does not charge old provider usage again when the local reply cache is hit', async () => {
  request.mockResolvedValueOnce({ ...plan(['若娜瓦']), cacheHit: true,
    usage: { inputTokens: 900, outputTokens: 120, cacheHitInputTokens: 500 },
    estimatedCost: { unit: 'CNY', minimum: 1, maximum: 2 } })
    .mockResolvedValueOnce({ ...answer(['d1']), usage: { inputTokens: 20, outputTokens: 5, cacheHitInputTokens: 0 },
      estimatedCost: { unit: 'CNY', minimum: 0.00004, maximum: 0.00008 } });
  searchEveryTerm([later]);

  const result = await runStoryTurn(parameters());

  expect(result.usage).toEqual({
    inputTokens: 20, outputTokens: 5, cacheHitInputTokens: 0,
    reportedRequests: 1, unreportedRequests: 0, localCacheHits: 1, deduplicatedRequests: 0, finalAnswerFromCache: false,
    estimatedCost: { unit: 'CNY', minimum: 0.00004, maximum: 0.00008, pricedRequests: 1 },
  });
  expect(formatStoryTurnUsage(result.usage)).toContain('合计 25 · 估算 ¥0.00004–¥0.00008');
  expect(formatStoryTurnCacheStatus(result.usage)).toBe('本轮有 1 次模型响应复用了本机缓存');
});

test('prominently labels an answer fulfilled entirely from the local response cache', async () => {
  request.mockResolvedValueOnce({ ...plan(['若娜瓦']), cacheHit: true })
    .mockResolvedValueOnce({ ...answer(['d1']), cacheHit: true });
  searchEveryTerm([later]);

  const result = await runStoryTurn(parameters());

  expect(result.usage).toMatchObject({ reportedRequests: 0, unreportedRequests: 0, localCacheHits: 2,
    deduplicatedRequests: 0, finalAnswerFromCache: true });
  expect(formatStoryTurnCacheStatus(result.usage)).toBe('回答来自本机缓存 · 本轮未发送模型请求');
});

test('labels a final answer served from local cache even when earlier model requests were sent', () => {
  expect(formatStoryTurnCacheStatus({ inputTokens: 10, outputTokens: 3, cacheHitInputTokens: 0,
    reportedRequests: 1, unreportedRequests: 0, localCacheHits: 1, deduplicatedRequests: 0, finalAnswerFromCache: true }))
    .toBe('最终回答来自本机缓存');
});

test('retries DeepSeek JSON-mode blank content once with a corrective prompt', async () => {
  request.mockResolvedValueOnce({ content: '   ', finish_reason: 'stop' })
    .mockResolvedValueOnce(plan(['若娜瓦']))
    .mockResolvedValueOnce(answer(['d1']));
  searchEveryTerm([later]);

  const result = await runStoryTurn(parameters());

  expect(result.reply).toContain('转述');
  expect(request).toHaveBeenCalledTimes(3);
  expect(request.mock.calls[0][0]).toMatchObject({ response_format: { type: 'json_object' } });
  expect(request.mock.calls[1][0].messages.at(-1)?.content).toContain('只输出 JSON 对象');
  const retryTrace = result.tools.find(trace => trace.name === 'model_format_retry');
  expect(retryTrace?.status).toBe('ok');
  expect(retryTrace?.output).toContain('"recovered":true');
});

test('raises the output limit when DeepSeek reports a truncated JSON response', async () => {
  request.mockResolvedValueOnce({ content: '{"intent":', finish_reason: 'length' })
    .mockResolvedValueOnce(plan(['若娜瓦']))
    .mockResolvedValueOnce(answer(['d1']));
  searchEveryTerm([later]);

  const result = await runStoryTurn(parameters());

  expect(result.reply).toContain('转述');
  expect(request.mock.calls[0][0]).not.toHaveProperty('max_tokens');
  expect(request.mock.calls[1][0]).toMatchObject({ max_tokens: 4096 });
});

test('retries a malformed final answer and accepts a JSON object wrapped in explanatory text', async () => {
  const final = JSON.stringify({ status: 'answered', reply: '任务里的角色转述了事件。[d1]', sourceIds: ['d1'] });
  request.mockResolvedValueOnce(plan(['若娜瓦']))
    .mockResolvedValueOnce({ content: '这里是回答：答案如下，不是 JSON。', finish_reason: 'stop' })
    .mockResolvedValueOnce({ content: `结果：\n\`\`\`json\n${final}\n\`\`\`` });
  searchEveryTerm([later]);

  const result = await runStoryTurn(parameters());

  expect(result.reply).toBe('任务里的角色转述了事件。[1]');
  expect(result.sources?.[0].questId).toBe(later.id);
  expect(request).toHaveBeenCalledTimes(3);
  expect(request.mock.calls[2][0].messages.at(-1)?.content).toContain('只输出 JSON 对象');
});

test('removes a cached response when it fails JSON validation so a user retry can fetch a fresh answer', async () => {
  request.mockResolvedValueOnce(plan(['若娜瓦']))
    .mockResolvedValueOnce({ content: 'not json', cacheStored: true, cacheKey: 'sha256-cache-key' })
    .mockResolvedValueOnce(answer(['d1']));
  searchEveryTerm([later]);

  const result = await runStoryTurn(parameters());

  expect(result.reply).toContain('转述');
  expect(invalidateModelCache).toHaveBeenCalledWith('sha256-cache-key');
});

test('does not retry an otherwise valid JSON object surrounded by prose', async () => {
  const planJson = JSON.stringify({ intent: 'story', keywords: ['若娜瓦'], recent: false, usePrevious: false });
  const answerJson = JSON.stringify({ status: 'answered', reply: '任务里的角色转述了事件。[d1]', sourceIds: ['d1'] });
  request.mockResolvedValueOnce({ content: `计划：${planJson}` })
    .mockResolvedValueOnce({ content: `回答：${answerJson}` });
  searchEveryTerm([later]);

  const result = await runStoryTurn(parameters());

  expect(result.reply).toBe('任务里的角色转述了事件。[1]');
  expect(request).toHaveBeenCalledTimes(2);
});

test('paginates broad local hits, merges cross-keyword candidates, then expands the selected task context', async () => {
  const target = detail(10113, '≤1.4.0', '若你困于无风之地', [
    ['蒙德曾由风神巴巴托斯庇护。', 'Mondstadt is associated with Barbatos.'],
    ['旧蒙德曾被暴君迭卡拉庇安统治。', 'Old Mondstadt was ruled by the tyrant Decarabian.'],
  ]);
  const generic = Array.from({ length: 67 }, (_, index) => detail(index + 1, '≤1.4.0', `普通任务 ${index + 1}`, []));
  const mondstadtHits = [...generic.slice(0, 67), target];
  const barbatosHits = [...generic.slice(0, 11), target];
  readVersions.mockResolvedValue([{ version: '≤1.4.0' }]);
  readQuest.mockImplementation(async id => id === target.id ? target : generic.find(quest => quest.id === id) ?? null);
  search.mockImplementation(async ({ keyword, offset, limit }: StorySearchOptions) => {
    const result = keyword.toLocaleLowerCase() === 'mondstadt' ? mondstadtHits
      : keyword.toLocaleLowerCase() === 'barbatos' ? barbatosHits : [];
    return page(result, result.length, offset, limit);
  });
  request.mockResolvedValueOnce(plan(['Mondstadt', 'Barbatos']))
    .mockResolvedValueOnce(tool('search_dialogue', { queries: ['Decarabian'] }))
    .mockResolvedValueOnce(answer(['d1'], '旧蒙德由迭卡拉庇安统治。'));

  const result = await runStoryTurn({ ...parameters(), question: '介绍一下蒙德的历史', scope: { kind: 'version', through: '≤1.4.0' } });
  const [, [research], [final]] = request.mock.calls;
  expect(research.tool_choice).toEqual({ type: 'function', function: { name: 'search_dialogue' } });
  expect(research.response_format).toBeUndefined();
  expect(final.tools).toBeUndefined();
  expect(final.tool_choice).toBeUndefined();
  expect(final.response_format).toEqual({ type: 'json_object' });
  expect(final.messages.map(message => message.role)).toEqual(['system', 'user']);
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

test('requires a new local search before answering broad history questions', async () => {
  const oldHistory = detail(10113, '≤1.4.0', '若你困于无风之地', [
    ['旧蒙德曾被暴君迭卡拉庇安统治。', 'Old Mondstadt was ruled by the tyrant Decarabian.'],
  ]);
  readVersions.mockResolvedValue([
    '7.2.0', '7.1.0', '5.3.0', '≤1.4.0',
  ].map(version => ({ version })));
  readQuest.mockImplementation(async id => [early, later, oldHistory].find(quest => quest.id === id) ?? null);
  search.mockImplementation(async ({ keyword }: StorySearchOptions) => {
    if (keyword === 'mondstadt' || keyword === 'barbatos') return page([later]);
    return keyword === 'decarabian' ? page([oldHistory]) : page([]);
  });
  request.mockResolvedValueOnce(plan(['Mondstadt', 'Barbatos']))
    .mockResolvedValueOnce(answer(['d1'], '目前找到的材料不足以介绍蒙德历史。', 'insufficient'))
    .mockResolvedValueOnce(tool('search_dialogue', { queries: ['Decarabian'] }))
    .mockImplementationOnce(async body => {
      const expanded = JSON.parse(body.messages[1].content!).researchResults[0].result;
      return answer([expanded.passages[0].matched], '补查找到的旧蒙德材料提到，迭卡拉庇安曾统治旧蒙德。');
    });

  const result = await runStoryTurn({ ...parameters(), question: '介绍一下蒙德的历史' });

  expect(result.reply).toContain('迭卡拉庇安');
  expect(result.sources).toEqual([expect.objectContaining({ questId: oldHistory.id, title: oldHistory.title.zh })]);
  expect(search.mock.calls.map(([options]) => options.keyword)).toEqual(['mondstadt', 'barbatos', 'decarabian']);
  expect(result.tools).toEqual(expect.arrayContaining([
    expect.objectContaining({ name: 'search_dialogue', status: 'ok', input: expect.stringContaining('Decarabian') }),
    expect.objectContaining({ name: 'model_format_retry', status: 'ok', output: expect.stringContaining('"recovered":true') }),
  ]));
  expect(request.mock.calls[2][0].messages.at(-1)?.content).toContain('必须先调用 search_dialogue');
});

test('history answers may cite initial evidence when a required search returns irrelevant matches', async () => {
  const localHistory = detail(20, '7.1.0', '旧蒙德往事', [['高塔暴君曾统治旧蒙德。', 'The tyrant once ruled Old Mondstadt.']]);
  const samePlace = detail(21, '7.1.0', '现在的风龙废墟', [['我们去风龙废墟采花吧。', 'Let us gather flowers in Stormterror’s Lair.']]);
  readQuest.mockImplementation(async id => [localHistory, samePlace].find(quest => quest.id === id) ?? null);
  search.mockImplementation(async ({ keyword }) => page(keyword === '风龙废墟' ? [samePlace] : [localHistory]));
  request.mockResolvedValueOnce(plan(['旧蒙德']))
    .mockResolvedValueOnce(tool('search_dialogue', { queries: ['风龙废墟'] }))
    .mockResolvedValueOnce(answer(['d1'], '高塔暴君曾统治旧蒙德。'));
  const turn = await runStoryTurn({ ...parameters(), question: '介绍旧蒙德的历史' });
  expect(turn.requests[2][1].content).toContain('采花');
  expect(turn.sources).toEqual([expect.objectContaining({ questId: localHistory.id })]);
});

test('a history excerpt retains a person introduced later in the same scene', async () => {
  const content = detail(23, '7.1.0', '吟游诗人的回忆', [
    ['旧蒙德被飓风围住。', 'A storm surrounded the old city.'],
    ['那时我没有人形。', 'I had no human form yet.'],
    ...Array.from({ length: 4 }, (): [string, string] => ['……', '...']),
    ['我现在的样子是借用一位朋友的。', 'I took the form of a friend.'],
    ['后来别处发生了一件事。', 'Later, something happened elsewhere.'],
  ]);
  content.dialogue.at(-1)!.talkId = 2;
  const secondary = detail(24, '5.3.0', '另一段回忆', [
    ['有人提起旧蒙德。', 'Someone mentioned the old city.'],
    ...Array.from({ length: 6 }, (): [string, string] => ['……', '...']),
    ['低相关对白的远处结尾。', 'The far end of the secondary passage.'],
  ]);
  readQuest.mockImplementation(async id => [content, secondary].find(quest => quest.id === id) ?? null);
  search.mockImplementation(async ({ keyword }) => page(keyword === '旧蒙德' ? [content, secondary] : []));
  request.mockResolvedValueOnce(plan(['旧蒙德']))
    .mockResolvedValueOnce(tool('search_dialogue', { queries: ['高塔'] }))
    .mockImplementationOnce(async ({ messages }) => {
      const { initial } = JSON.parse(messages[1].content!);
      const excerpt = initial.passages[0].lines[0];
      expect(excerpt.zh).toContain('借用一位朋友');
      expect(excerpt.zh).not.toContain('后来别处');
      expect(initial.passages[1].lines[0].zh).not.toContain('低相关对白的远处结尾');
      return answer([excerpt.id], '温迪提到自己借用了朋友的样子。');
    });
  const turn = await runStoryTurn({ ...parameters(), question: '介绍旧蒙德的历史和反抗的起因' });
  expect(turn.sources?.[0].zh).toContain('借用一位朋友');
  request.mockResolvedValueOnce(plan([], { usePrevious: true })).mockResolvedValueOnce(answer(['d1']));
  const followup = await runStoryTurn({ ...parameters(), question: '那段原话呢？', previous: [turn] });
  expect(followup.sources?.[0].zh).toContain('借用一位朋友');
  expect(followup.sources?.[0].zh).not.toContain('后来别处');
});

test('an explicitly named task reads scoped neighbors first and aligns rendered markers with the cited task', async () => {
  const named = { ...later, title: { en: "Venti's New Plan", zh: '温迪的新计划' }, seriesKey: 'chapter',
    suggestedNextQuestIds: [13] };
  const before = { ...early, seriesKey: 'chapter', suggestedNextQuestIds: [named.id] };
  const beyond = detail(13, '7.2.0', '后续剧透', []);
  readQuest.mockImplementation(async id => [before, named, beyond].find(quest => quest.id === id) ?? null);
  request.mockResolvedValueOnce(plan(['温迪', '天空之琴']))
    .mockImplementationOnce(async ({ messages }) => {
      const tasks = JSON.parse(messages[1].content!).namedTasks;
      const id = tasks[0].passages[0].id;
      return { content: JSON.stringify({ status: 'answered', reply: '正文提到了角色转述。 [d999]', sourceIds: [id] }) };
    })
    .mockImplementationOnce(async ({ messages }) => {
      const tasks = JSON.parse(messages[1].content!).namedTasks;
      expect(tasks.map(({ description, relation }: { description: { questId: number }; relation: string }) =>
        [description.questId, relation])).toEqual([[12, 'named'], [11, 'before']]);
      return { content: JSON.stringify({ status: 'answered', reply: '正文提到了角色转述。[' + tasks[0].passages[0].id + ']' }) };
    });
  const result = await runTurn({ ...parameters(), question: '《温迪的新计划》中发生了什么？',
    scope: { kind: 'version', through: '7.1.0' } }, {
    ...dependencies, readQuestSummaries: async () => [before, named, beyond],
  });
  expect(readQuest.mock.calls.map(([id]) => id)).toEqual([12, 11]);
  expect(search).not.toHaveBeenCalled();
  expect(result.reply).toBe('正文提到了角色转述。[1]');
  expect(result.sources).toEqual([expect.objectContaining({ questId: 12, itemId: '12-0' })]);
});

test('the application renders the saved English-to-Chinese exercise direction after validating the source language', async () => {
  request.mockResolvedValueOnce(plan([], { intent: 'language' }))
    .mockResolvedValueOnce({ content: JSON.stringify({ status: 'answered', reply: '可以用来鼓励别人试一试。',
      exercise: { sourceText: '你可以试一下。' } }) })
    .mockResolvedValueOnce({ content: JSON.stringify({ status: 'answered', reply: '可以用来鼓励别人试一试。',
      exercise: { sourceText: 'You should give it a try.' } }) });
  const result = await runStoryTurn({ ...parameters(), question: '教我 give it a try 怎么用。', memory: { enabled: true,
    entries: [{ id: 'english', kind: 'english', entityId: null, text: '以「一分钟跟练」为标题给我一道英译中题。' }] } });
  expect(result.reply).toContain('一分钟跟练\n请把下面的英文译成中文\nYou should give it a try.');
  expect(result.tools).toContainEqual(expect.objectContaining({ name: 'model_format_retry', status: 'ok' }));
});

test('does not let a broad history question bypass retrieval with an empty plan', async () => {
  request.mockResolvedValueOnce(plan([])).mockResolvedValueOnce(plan([]));

  await expect(runStoryTurn({ ...parameters(), question: '介绍一下蒙德的历史' }))
    .rejects.toThrow('宽泛历史问题没有提取到可检索的人名、地名或主题词');

  expect(search).not.toHaveBeenCalled();
  expect(request).toHaveBeenCalledTimes(2);
  expect(request.mock.calls[1][0].messages.at(-1)?.content).toContain('提取可搜索的人名、地名或主题词');
});

test('does not force story retrieval for a language question that mentions history', async () => {
  request.mockResolvedValueOnce(plan([], { intent: 'language' }))
    .mockResolvedValueOnce(answer([], '“history”表示“历史”。'));

  const result = await runStoryTurn({ ...parameters(), question: 'history是什么意思？' });

  expect(result.reply).toContain('历史');
  expect(search).not.toHaveBeenCalled();
  expect(request).toHaveBeenCalledTimes(2);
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
  request.mockResolvedValueOnce(plan(['若娜瓦'], { research: true })).mockResolvedValueOnce(tool('read_dialogue_context', { sourceId: 'd1' })).mockResolvedValueOnce(answer(['d1']));
  const result = await runStoryTurn(parameters());
  expect(result.requests[1][1].content).not.toContain('开场');
  expect(JSON.parse(result.requests[2][1].content!).researchResults).toMatchObject([{ name: 'read_dialogue_context', status: 'ok' }]);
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

test('separates conversation history from verified follow-up evidence and unrelated conversations', async () => {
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
  const context = JSON.parse(result.requests[1][1].content!);
  expect(context.conversationHistory).toEqual([expect.objectContaining({ reply: '不应把旧答案当作资料', evidence: false })]);
  expect(JSON.stringify(context.priorPassages)).not.toContain('不应');
  expect(JSON.stringify(result.requests)).not.toContain('范围外的问题');
});

test('failed turns retain a retryable error and never enter later conversation context', async () => {
  const failed = createFailedStoryTurn({
    id: 'failed-1', question: '不要把失败答案当成证据', scope: { kind: 'version', through: '7.2.0' }, anchor: null,
    error: '本地索引损坏', model: 'test-model', createdAt: 1_795_000_000_000,
    diagnostics: {
      tools: [{ name: 'search_dialogue', status: 'error', input: '{}', output: '{"error":"index"}' }], requests: [],
      usage: { inputTokens: 12, outputTokens: 3, cacheHitInputTokens: 4, reportedRequests: 1,
        unreportedRequests: 0, localCacheHits: 0, deduplicatedRequests: 0 },
    },
  });
  expect(failed).toMatchObject({ status: 'failed', reply: '', error: '本地索引损坏', id: 'failed-1', createdAt: 1_795_000_000_000,
    usage: { inputTokens: 12, outputTokens: 3, cacheHitInputTokens: 4 } });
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
  request.mockResolvedValueOnce(plan(['lava'])).mockResolvedValueOnce(answer([], 'Lava 是个神秘角色。'))
    .mockResolvedValueOnce(answer([], '没有能证实它是角色的出处。', 'insufficient'));
  const result = await runStoryTurn({ ...parameters(), question: '「Lava」在剧情里指什么？' });
  expect(result.reply).toContain('还没有能确认答案的出处');
  expect(JSON.stringify(result.requests)).toContain('Pretend the floor is lava');
  expect(JSON.stringify(result.requests)).not.toContain('Delavati');
});

test('a failed local index is visible and cannot turn into a no-results answer', async () => {
  request.mockResolvedValueOnce(plan(['若娜瓦'], { research: true })).mockResolvedValueOnce(tool('search_dialogue', { queries: ['别名'] }));
  search.mockImplementation(async ({ keyword }: StorySearchOptions) => {
    if (keyword === '别名') throw new Error('本地任务索引损坏');
    return { hits: [], totalHits: 0 };
  });
  await expect(runStoryTurn(parameters())).rejects.toThrow('本地任务索引损坏');
});

test('rejects invented references', async () => {
  request.mockResolvedValueOnce(plan(['若娜瓦'])).mockResolvedValueOnce(answer(['made-up'])).mockResolvedValueOnce(answer(['made-up']));
  await expect(runStoryTurn(parameters())).rejects.toThrow('校验引用');
});

test('keeps verified inline citations beyond six and ignores an auxiliary list when inline citations exist', async () => {
  const quests = Array.from({ length: 4 }, (_, index) => detail(30 + index, '7.1.0', 'Klee story ' + index,
    Array.from({ length: 2 }, (_, line) => ['可莉的故事。', 'Klee found treasure ' + index + ' at location ' + line + '.'])));
  readQuest.mockImplementation(async id => quests.find(quest => quest.id === id) ?? null);
  searchEveryTerm(quests);
  request.mockResolvedValueOnce(plan(['Klee'])).mockImplementationOnce(async ({ messages }) => {
    const { initial } = JSON.parse(messages[1].content!);
    const sources = initial.passages.flatMap((passage: { lines?: Array<{ id: string }> }) => passage.lines ?? []);
    return { content: JSON.stringify({ status: 'answered', reply: 'Eight passages describe Klee. ' +
      sources.map((source: { id: string }) => '[' + source.id + ']').join(' '), sourceIds: { redundant: 'D999' } }) };
  });
  const turn = await runStoryTurn({ ...parameters(), question: 'how do you think about klee' });
  expect(turn.sources).toHaveLength(8);
  expect(turn.reply).toContain('[6] [7] [8]');
  expect(request).toHaveBeenCalledTimes(2);
});

test('maps an exact local dialogue ID back to the current citation object', async () => {
  searchEveryTerm([later]);
  request.mockResolvedValueOnce(plan(['若娜瓦'])).mockImplementationOnce(async body => {
    const userMessage = body.messages.find(message => message.role === 'user' && typeof message.content === 'string');
    const context = JSON.parse(userMessage?.content ?? '{}');
    const source = context.initial.passages.flatMap((passage: { lines?: Array<{ id: string; questId: number; dialogId: number }> }) => passage.lines ?? [])
      .find((line: { questId: number }) => line.questId === later.id);
    expect(source).toBeDefined();
    return { content: JSON.stringify({ status: 'answered', reply: '任务里的角色转述了事件。[' + source.id + ']', sourceIds: [source.dialogId] }) };
  });

  const result = await runStoryTurn(parameters());
  expect(result.sources).toEqual([expect.objectContaining({ questId: later.id, dialogId: expect.any(Number) })]);
});

test('records invalid model citation IDs alongside the available local IDs', async () => {
  searchEveryTerm([later]);
  request.mockResolvedValueOnce(plan(['若娜瓦'])).mockResolvedValueOnce(answer(['made-up'])).mockResolvedValueOnce(answer(['made-up']));
  let caught: unknown;
  try {
    await runStoryTurn(parameters());
  } catch (error) {
    caught = error;
  }

  expect(caught).toBeInstanceOf(Error);
  const diagnostics = storyTurnDiagnostics(caught);
  const citationTrace = diagnostics?.tools?.find(trace => trace.name === 'validate_citations');
  expect(citationTrace?.status).toBe('error');
  expect(citationTrace?.input).toContain('made-up');
  expect(citationTrace?.input).toContain('dialogId');
});

test('a removed quest and a missing line do not prevent fresh retrieval without new keywords', async () => {
  searchEveryTerm([later]);
  request.mockResolvedValueOnce(plan(['若娜瓦'])).mockResolvedValueOnce(answer(['d1', 'd2']));
  const prior = await runStoryTurn(parameters());
  prior.sources![0].questId = 999;
  prior.sources![1].itemId = 'removed';
  readQuest.mockClear();
  search.mockClear();
  request.mockResolvedValueOnce(plan([], { usePrevious: true })).mockResolvedValueOnce(answer(['d1']));
  const result = await runTurn({ ...parameters(), previous: [prior], question: '原话呢？' },
    { ...dependencies, readQuestSummaries: async () => [later] });
  expect(readQuest).not.toHaveBeenCalledWith(999);
  expect(search).toHaveBeenCalled();
  expect(JSON.parse(result.requests[1][1].content!)).toMatchObject({ staleReferences: 2, priorPassages: [] });
  expect(result.sources![0].questId).toBe(later.id);
});

test('a stale line keeps valid evidence and does not hide storage failures', async () => {
  searchEveryTerm([later]);
  request.mockResolvedValueOnce(plan(['若娜瓦'])).mockResolvedValueOnce(answer(['d1', 'd2']));
  const prior = await runStoryTurn(parameters());
  prior.sources![0].itemId = 'removed';
  const input = { ...parameters(), question: '原话呢？', previous: [prior] };
  request.mockResolvedValueOnce(plan([], { usePrevious: true })).mockResolvedValueOnce(answer(['d1']));
  const turn = await runStoryTurn(input);
  expect(JSON.parse(turn.requests[1][1].content!).priorPassages).toHaveLength(1);
  request.mockResolvedValueOnce(plan([], { usePrevious: true }));
  readQuest.mockResolvedValueOnce(null);
  await expect(runStoryTurn(input)).rejects.toThrow('找不到本地任务正文');
});

function localArchive() {
  const entry = { id: 'relics:1', category: 'relics' as const, zh: '恩典之华', en: 'Blossom of Grace' };
  return {
    latest: async () => '7.2.0',
    search: jest.fn(async () => [entry]),
    read: jest.fn(async () => ({ entry, texts: [{ language: 'CHS' as const, title: entry.zh, content: '晨星的长女曾是领航者。' }] })),
    linked: () => [],
  } satisfies NonNullable<StoryAgentDependencies['archive']>;
}

test('retrieves and cites a local artifact without creating a quest target', async () => {
  const archive = localArchive();
  request.mockResolvedValueOnce(plan(['恩典之华'])).mockResolvedValueOnce(answer(['d1'], '文中提到晨星的长女曾是领航者。'));
  const result = await runTurn({ ...parameters(), question: '圣遗物「恩典之华」的故事说了什么？' }, { ...dependencies, archive });
  expect(archive.search).toHaveBeenCalledWith('恩典之华');
  expect(JSON.stringify(result.requests.at(-1))).toContain('晨星的长女曾是领航者');
  expect(result.sources).toMatchObject([{ questId: null, archiveCategory: 'relics', itemId: 'relics:1' }]);
});

test.each(['older', 'restricted', 'disabled'])('excludes undated archive evidence when %s', async mode => {
  const archive = localArchive();
  const input = { ...parameters(), question: '圣遗物「恩典之华」的故事说了什么？' };
  if (mode === 'older') input.scope.through = '7.1.0';
  if (mode === 'restricted') input.access.accessThroughVersion = '7.1.0';
  if (mode === 'disabled') input.access.archiveAccess = false;
  request.mockResolvedValueOnce(plan(['恩典之华'])).mockResolvedValue(answer([], '没有找到相关资料。', 'insufficient'));
  await runTurn(input, { ...dependencies, archive });
  expect(archive.search).not.toHaveBeenCalled();
});

test('limits attached archive reads to links from the current quest', async () => {
  const archive = localArchive();
  const linked = jest.fn(() => ['relics:1']);
  request.mockResolvedValueOnce(plan(['恩典之华'])).mockResolvedValue(answer(['d1'], '文中提到晨星的长女曾是领航者。'));
  await runTurn({
    ...parameters(), question: '圣遗物「恩典之华」的故事说了什么？',
    scope: { kind: 'attached' }, anchor: { questId: 11, itemId: '11-0', origin: 'read' },
  }, { ...dependencies, archive: { ...archive, linked } });
  expect(linked).toHaveBeenCalledWith(11);
  expect(archive.read).toHaveBeenCalledWith('relics:1', 'relics');
  expect(archive.search).not.toHaveBeenCalled();
});

test('fails visibly on a mismatched archive shard', async () => {
  const archive = localArchive();
  request.mockResolvedValueOnce(plan(['恩典之华']));
  await expect(runTurn({ ...parameters(), question: '圣遗物「恩典之华」的故事说了什么？' },
    { ...dependencies, archive: { ...archive, read: async () => null } })).rejects.toThrow('游戏设定目录与正文不一致');
});
