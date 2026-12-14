import type { QuestDetail } from '../../types/genshin';
import { runStoryTurn, type StoryAgentDependencies, type StoryTurn } from '../story-agent';
import { focusStoryQuestion, memberTerms, relatedGroupLabel } from '../story-focus';
import { rankStoryCandidates } from '../story-retrieval';

type Line = [zh: string, en: string, talkId?: number];
const pause: Line = ['听，潮水来了。', 'Listen to the tide.'];
const input = (question: string) => ({
  question, model: 'test', scope: { kind: 'version' as const, through: '1.0.0' },
  access: { archiveAccess: true, accessThroughVersion: '2.0.0' }, anchor: null,
  signal: new AbortController().signal, previous: [] as StoryTurn[],
});
const json = (body: object) => ({ content: JSON.stringify(body) });
const plan = (keyword: string, options = {}) =>
  json({ intent: 'story', keywords: [keyword], recent: false, usePrevious: false, ...options });
const answer = (reply: string) => json({ status: 'answered', reply });
const context = (turn: StoryTurn) => JSON.parse(turn.requests.at(-1)![1].content!);
const searches = (turn: StoryTurn) => turn.tools.filter(t => t.name === 'search_dialogue').map(t => JSON.parse(t.output));

// Cite only IDs actually exposed to the model, independent of passage ordering.
function cite(reply: string, ...phrases: string[]): StoryAgentDependencies['requestModel'] {
  return async ({ messages }) => {
    const { initial } = JSON.parse(messages[1].content!);
    type LineView = { id: string; zh?: string; en?: string };
    const lines: LineView[] = initial.passages.flatMap((passage: { lines: LineView[] }) => passage.lines);
    const citations = phrases.map(text => {
      const line = lines.find(row => (row.en || row.zh)?.includes(text));
      if (!line) throw new Error('Missing evidence for ' + text);
      return '[' + line.id + ']';
    });
    return answer(reply + citations.join(''));
  };
}

function setup(...lines: Line[]) {
  const quest: QuestDetail = {
    id: 10, version: '1.0.0', type: 'AQ', title: { zh: '远航', en: 'The Voyage' },
    description: { zh: '海上见闻', en: 'At sea' }, steps: [], stepCount: 0, dialogueCount: lines.length,
    wordCount: 0, vocabulary: [], qualityWarnings: [],
    dialogue: lines.map(([zh, en, talkId = 1], i) => ({
      id: 'line-' + i, dialogId: 100 + i, talkId, text: { zh, en }, role: { zh: '船长', en: 'Captain' }, fallbackRole: '',
    })),
  };
  const requestModel = jest.fn<ReturnType<StoryAgentDependencies['requestModel']>, Parameters<StoryAgentDependencies['requestModel']>>();
  const searchCandidates = jest.fn<ReturnType<StoryAgentDependencies['searchCandidates']>, Parameters<StoryAgentDependencies['searchCandidates']>>()
    .mockImplementation(async ({ keyword, versions }) => {
      expect(versions).toEqual(['1.0.0']);
      const found = lines.some(([zh, en]) => zh.includes(keyword) || en.toLowerCase().includes(keyword.toLowerCase()));
      const hits = found ? [{ questId: 10, version: quest.version, titleMatch: false }] : [];
      return { hits, totalHits: hits.length };
    });
  return { requestModel, searchCandidates, readQuest: async () => quest, lookupTerm: async () => null,
    readVersions: async () => [{ version: '2.0.0' }, { version: '1.0.0' }] };
}

test.each([
  ['港口三卫都有谁？', '港口三卫', '其中一位是小帆。', 'zh', 'en'],
  ['Who are the Three Guards?', 'Three Guards', 'One of them is Finn.', 'en', 'zh'],
])('keeps distant introductions from the same talk only, with bilingual source IDs: %s', async (question, term, reply, lang, other) => {
  const intro = { zh: '这位名叫小帆。', en: 'This one is named Finn.' };
  const deps = setup(['我是港口三卫之一。', 'I am one of the Three Guards.'],
    pause, pause, pause, pause, pause, [intro.zh, intro.en], ['这位名叫小舟。', 'This one is named Joe.', 2]);
  const text = lang === 'zh' ? intro.zh : intro.en;
  deps.requestModel.mockResolvedValueOnce(plan(term)).mockImplementationOnce(cite(reply, text));
  const turn = await runStoryTurn(input(question), deps);
  const { initial, plan: trace } = context(turn);
  expect(trace.focus).toBe('members');
  expect(initial.passages[0].lines).toContainEqual(expect.objectContaining({ id: turn.sources![0].id, [lang]: text }));
  expect(JSON.stringify(initial)).not.toMatch(/小舟|Joe/);
  expect(initial.passages[0].lines[0]).not.toHaveProperty(other);
  expect(initial).not.toHaveProperty('recall');
  const [full] = searches(turn);
  expect(full.recall.loadedTasks).toBe(1);
  expect(full.passages[0].lines).toContainEqual(expect.objectContaining({ ...intro, itemId: 'line-6', id: turn.sources![0].id }));
  expect(turn.sources).toMatchObject([{ ...intro, itemId: 'line-6' }]);
});

test('reasons from two separate scenes of one quest can both be cited', async () => {
  const deps = setup(['因为暗礁，灯塔必须点亮。', 'The lighthouse must be lit because of the reef.'],
    pause, pause, pause, pause, pause, ['为了引船入港，灯塔必须点亮。', 'The lighthouse must guide ships home.', 2]);
  deps.requestModel.mockResolvedValueOnce(plan('灯塔')).mockImplementationOnce(cite('避开暗礁，引船入港。', '暗礁', '引船入港'));
  const turn = await runStoryTurn(input('为什么要点亮灯塔？'), deps);
  expect(context(turn).plan.focus).toBe('cause');
  expect(context(turn).initial.passages).toHaveLength(2);
  expect(turn.sources?.map(s => s.itemId).sort()).toEqual(['line-0', 'line-6']);
});

test.each(['雾笛', '空港'])('a redundant follow-up search permits only one more round for %s', async term => {
  const deps = setup(['码头的灯塔点亮了。', 'The lighthouse on the pier was lit.'],
    ['因为雾笛坏了。', 'Because the foghorn broke.', 2]);
  const call = (keyword: string) => ({ tool_calls: [{ id: keyword, type: 'function',
    function: { name: 'search_dialogue', arguments: JSON.stringify({ queries: [keyword] }) } }] });
  deps.requestModel.mockResolvedValueOnce(plan('灯塔', { research: true, usePrevious: true, focus: 'cause' }))
    .mockResolvedValueOnce(call('码头')).mockResolvedValueOnce(call(term)).mockImplementationOnce(cite('灯塔亮了。', '灯塔'));
  const params = input('那是什么原因？');
  params.previous.push({ question: '港口发生了什么？', reply: '灯塔亮了。', scopeKey: 'version:1.0.0',
    requests: [], tools: [], provider: 'test', model: 'test' });
  const turn = await runStoryTurn(params, deps);
  expect(turn.requests).toHaveLength(4);
  expect(context(turn).researchResults).toMatchObject([
    { result: { status: 'no_new_evidence', passages: [] } },
    { result: { status: term === '雾笛' ? 'matches' : 'no_matches' } },
  ]);
  expect(searches(turn)[1].passages[0].lines[0]).toMatchObject({ id: turn.sources![0].id, itemId: 'line-0', en: expect.any(String) });
});

test('language and reading practice keep their own context despite a roster question', async () => {
  const deps = setup();
  deps.requestModel.mockResolvedValueOnce(plan('三卫', { intent: 'language', focus: 'members' }))
    .mockResolvedValueOnce(answer('可以说 “Who are the three guards?”'));
  const params = input('三卫都有谁？用英语怎么说？');
  const turn = await runStoryTurn(params, deps);
  expect(context(turn).plan.focus).toBeUndefined();
  deps.requestModel.mockResolvedValueOnce(json({ reply: '表达正确。', english: 'Who are the three guards?' }));
  const practice = { questId: 10, questTitle: 'The Voyage', questionId: 'q1', question: 'Who are the three guards?',
    translation: '三卫都有谁？', reference: 'Finn, Sam and Pat.', evidence: ['Captain: Finn, Sam and Pat.'] };
  const tutor = await runStoryTurn({ ...params, practice }, deps);
  expect(tutor.requests).toHaveLength(1);
  expect(deps.searchCandidates).not.toHaveBeenCalled();
});

test('a misremembered number needs a unique alternative in scoped dialogue', async () => {
  const terms = memberTerms('介绍一下港口四卫', ['港口四卫'], false);
  const quest = await setup(['港口三卫的首领。', 'Leader of the Three Guards.']).readQuest();
  const other = await setup(['港口五卫。', 'The Five Guards.']).readQuest();
  expect(relatedGroupLabel(terms, [])).toBeUndefined();
  expect(relatedGroupLabel(terms, [quest])).toBe('三卫');
  expect(relatedGroupLabel(terms, [quest, other])).toBeUndefined();
  expect(memberTerms('介绍一下八重神子', ['八重神子'], false)).toEqual([]);
  expect(memberTerms('Who are the Three Guards?', ['the three guards'], true)).not.toContain('the ');
  expect(focusStoryQuestion('Why are the Three Guards missing?')).toBe('cause');
});

test('equivalent names share a score without losing a title hit or depending on term order', () => {
  const page = (keyword: string, totalHits: number, titleMatch: boolean) => ({
    keyword, group: 'harbour', offset: 0, page: { totalHits, hits: [{ questId: 10, version: '1', titleMatch }] },
  });
  const zh = page('港口', 20, true);
  const en = page('harbour', 12, false);
  const both = rankStoryCandidates([zh, en], ['1'], false)[0];
  expect(both.titleMatches).toBe(1);
  expect(both.score).toBe(rankStoryCandidates([en, zh], ['1'], false)[0].score);
  expect(both.score).toBe(rankStoryCandidates([page('港口', 12, true)], ['1'], false)[0].score);
});
