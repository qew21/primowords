jest.mock('react-native', () => ({ Platform: { OS: 'web' } }), { virtual: true });
jest.mock('expo-sqlite', () => {
  // Use SQLite itself for migrations, uniqueness, account scoping and transactions.
  const { DatabaseSync } = jest.requireActual('node:sqlite');
  const database = new DatabaseSync(':memory:');
  return { openDatabaseAsync: async () => ({
    execAsync: async (sql: string) => database.exec(sql),
    getFirstAsync: async (sql: string, ...parameters: unknown[]) => database.prepare(sql).get(...parameters) ?? null,
    getAllAsync: async (sql: string, ...parameters: unknown[]) => database.prepare(sql).all(...parameters),
    runAsync: async (sql: string, ...parameters: unknown[]) => database.prepare(sql).run(...parameters),
    withTransactionAsync: async (operation: () => Promise<void>) => {
      database.exec('BEGIN');
      try { await operation(); database.exec('COMMIT'); }
      catch (error) { database.exec('ROLLBACK'); throw error; }
    },
  }) };
}, { virtual: true });

import { readStoryMemory, removeStoryMemoryEntry, saveStoryMemoryEntry, setStoryMemoryEnabled } from '../browser-story-history.web';
import { runStoryTurn, type StoryAgentDependencies } from '../story-agent';
import { readStoryMemoryCommand, selectStoryMemory, STORY_MEMORY_REQUEST_LIMIT, STORY_MEMORY_TOTAL_LIMIT } from '../story-memory';
import { storyKeywords } from '../story-retrieval';
import type { QuestDetail } from '../../types/genshin';

const interest = { id: 'interest-1', kind: 'interest', text: '蒙德旧史', entityId: null } as const;
const english = { id: 'english-1', kind: 'english', text: '每次只练一个英语表达', entityId: null } as const;
const oldMondstadt: QuestDetail = {
  id: 10, version: '1.0.0', type: 'AQ', title: { zh: '风与旧城', en: 'Wind and the Old City' },
  description: { zh: '在废墟中回顾蒙德旧史。', en: 'Visit the ruins of Old Mondstadt.' },
  dialogue: [], steps: [], stepCount: 0, dialogueCount: 0, wordCount: 0, vocabulary: [], qualityWarnings: [],
};
const preferences = { archiveAccess: true, accessThroughVersion: '1.1.0' };

test('a new session recommends within scope, applies teaching preferences, and reflects later edit and deletion', async () => {
  const account = 'reader';
  await expect(readStoryMemory(account)).resolves.toEqual({ enabled: true, entries: [] });
  await saveStoryMemoryEntry(account, interest, false);
  await saveStoryMemoryEntry(account, english, false);

  const searchCandidates = jest.fn<ReturnType<StoryAgentDependencies['searchCandidates']>, Parameters<StoryAgentDependencies['searchCandidates']>>()
    .mockImplementation(async ({ keyword }) => keyword === '蒙德旧史'
      ? { totalHits: 1, hits: [{ questId: 10, version: '1.0.0', titleMatch: false }] }
      : { totalHits: 0, hits: [] });
  const requestModel = jest.fn<ReturnType<StoryAgentDependencies['requestModel']>, Parameters<StoryAgentDependencies['requestModel']>>();
  const dependencies: StoryAgentDependencies = {
    searchCandidates, requestModel, readVersions: async () => [{ version: '1.1.0' }, { version: '1.0.0' }],
    readQuestSummaries: async () => [oldMondstadt],
    readQuest: async id => id === 10 ? oldMondstadt : null, lookupTerm: async () => null,
  };
  const ask = async (question: string, intent: string, reply?: string, sourceIds: string[] = [], recommendStory = false) => {
    requestModel.mockResolvedValueOnce({ content: JSON.stringify({ intent, keywords: [], recent: false, usePrevious: false, recommendStory }) });
    if (reply) requestModel.mockResolvedValueOnce({
      content: JSON.stringify({ status: 'answered', reply: reply + sourceIds.map(id => '[' + id + ']').join(''), sourceIds }),
    });
    return runStoryTurn({ question, model: 'codex-stub', scope: { kind: 'version', through: '1.0.0' },
      access: preferences, anchor: null, previous: [], memory: await readStoryMemory(account), signal: new AbortController().signal,
    }, dependencies);
  };

  const recommendation = await ask('接下来读什么？', 'general', '推荐《风与旧城》。', ['d1']);
  expect(recommendation.sources?.[0]).toMatchObject({ questId: 10, version: '1.0.0' });
  expect(searchCandidates).toHaveBeenCalledWith(expect.objectContaining({ keyword: '蒙德旧史', versions: ['1.0.0'] }));
  expect(JSON.parse(recommendation.requests[0][1].content!).savedMemory).toBeUndefined();
  expect(JSON.parse(recommendation.requests[1][1].content!).savedMemory).toEqual({ interest: ['我对蒙德旧史感兴趣。'] });

  const naturalQuestion = '我想选一段符合我兴趣的原神剧情读读，你会推荐什么？';
  const natural = await ask(naturalQuestion, 'story', '推荐《风与旧城》。', ['d1'], true);
  expect(natural.sources?.[0].questId).toBe(10);
  expect(JSON.parse(natural.requests[0][1].content!).savedMemory).toBeUndefined();

  const practice = await ask('今天练一个英语表达', 'language', 'Try “Let’s give it a go.”');
  expect(JSON.parse(practice.requests[1][1].content!).savedMemory).toEqual({ english: ['每次只练一个英语表达'] });
  const unrelated = await ask('你好', 'general', '你好！');

  await saveStoryMemoryEntry(account, { ...interest, text: '风与旧城' }, true);
  const exactTitle = await ask('接下来读什么？', 'general', '推荐《风与旧城》。', ['d1']);
  expect(JSON.parse(exactTitle.requests[1][1].content!).initial).toMatchObject({ matchedInterestTitles: true });
  expect(exactTitle.sources?.[0]).toMatchObject({ questId: 10, taskField: { field: 'description' } });

  await saveStoryMemoryEntry(account, { ...english, text: '先给英文原句' }, true);
  await removeStoryMemoryEntry(account, interest.id);
  const nextRecommendation = await ask('接下来读什么？', 'general');
  expect(nextRecommendation.sources).toEqual([]);
  expect(nextRecommendation.requests).toHaveLength(1);
  expect(nextRecommendation.reply).toContain('给我一点线索');
  const naturalAfterDelete = await ask(naturalQuestion, 'story', undefined, [], true);
  expect(naturalAfterDelete.requests).toHaveLength(1);
  expect(naturalAfterDelete.tools.some(tool => tool.name === 'saved_memory')).toBe(false);
  expect(searchCandidates).toHaveBeenCalledTimes(2);
  const nextPractice = await ask('这次只给英文', 'language', 'Let’s give it a go.');
  expect(JSON.parse(nextPractice.requests[1][1].content!)).toMatchObject({ question: '这次只给英文', savedMemory: { english: ['先给英文原句'] } });
  expect(nextPractice.requests[1][0].content).toContain('当前问题的明确要求优先');
  expect((await ask('你好', 'general', '你好！')).requests).toEqual(unrelated.requests);

  await setStoryMemoryEnabled(account, false);
  expect(JSON.parse((await ask('再练一句英语', 'language', 'Give it a try.')).requests[1][1].content!).savedMemory).toBeUndefined();
  await setStoryMemoryEnabled(account, true);
  expect((await readStoryMemory(account)).entries).toEqual([{ ...english, text: '先给英文原句' }]);
  await expect(readStoryMemory('another-account')).resolves.toEqual({ enabled: true, entries: [] });
});

test('deduplicates confirmed aliases and prevents an editor from restoring a deleted row', async () => {
  const account = 'alias-reader';
  await saveStoryMemoryEntry(account, { ...interest, text: '温迪', entityId: 'venti' }, false);
  await expect(saveStoryMemoryEntry(account, { ...interest, id: 'alias', text: 'Venti', entityId: 'venti' }, false))
    .rejects.toThrow('已有相同的记忆');
  await removeStoryMemoryEntry('another-account', interest.id);
  expect((await readStoryMemory(account)).entries).toHaveLength(1);
  await removeStoryMemoryEntry(account, interest.id);
  await expect(saveStoryMemoryEntry(account, { ...interest, text: '璃月' }, true)).rejects.toThrow('这条记忆已删除');
  expect((await readStoryMemory(account)).entries).toEqual([]);
});

test('accepts single-character names and rejects interests that cannot be searched', async () => {
  const account = 'single-character-reader';
  expect(storyKeywords(['魈'])).toEqual(['魈']);
  await saveStoryMemoryEntry(account, { ...interest, text: '魈' }, false);
  await expect(saveStoryMemoryEntry(account, { ...interest, id: 'punctuation', text: '？' }, false)).rejects.toThrow('可检索');
  expect((await readStoryMemory(account)).entries).toEqual([{ ...interest, text: '我对魈感兴趣。' }]);
});

test('preserves the wording of an interest note while deduplicating its search topic', async () => {
  const account = 'personal-notes';
  await saveStoryMemoryEntry(account, { ...interest, text: '我一直喜欢蒙德旧史。' }, false);
  await expect(saveStoryMemoryEntry(account, { ...interest, id: 'duplicate' }, false)).rejects.toThrow('已有相同的记忆');
  expect((await readStoryMemory(account)).entries).toEqual([{ ...interest, text: '我一直喜欢蒙德旧史。' }]);
});

test('bounds saved text across categories and rejects oversized writes without removing old notes', async () => {
  const account = 'memory-budget';
  const entry = (index: number, size: number) => ({ ...english, id: String(index), text: `${index}${'练'.repeat(size - 1)}` });
  for (let index = 0; index < 8; index++) await saveStoryMemoryEntry(account, entry(index, 120), false);
  await saveStoryMemoryEntry(account, entry(8, 10), false);
  await saveStoryMemoryEntry(account, { ...interest, text: '蒙德旧史' }, false);
  const existing = await readStoryMemory(account);
  expect(existing.entries.reduce((length, item) => length + Array.from(item.text).length, 0)).toBeLessThan(STORY_MEMORY_TOTAL_LIMIT);
  await expect(saveStoryMemoryEntry(account, entry(9, 30), false)).rejects.toThrow('记忆总长度');
  await expect(saveStoryMemoryEntry(account, entry(8, 40), true)).rejects.toThrow('记忆总长度');
  expect(await readStoryMemory(account)).toEqual(existing);
  await saveStoryMemoryEntry(account, entry(0, 80), true);
  await saveStoryMemoryEntry(account, entry(9, 30), false);
  const memory = await readStoryMemory(account);
  const selected = selectStoryMemory(memory, { english: true, interest: false });
  expect(JSON.stringify(selected).length).toBeLessThanOrEqual(STORY_MEMORY_REQUEST_LIMIT);
  expect(selected?.interest).toBeUndefined();
  expect(selected?.english?.[0]).toBe(entry(9, 30).text);
  expect(selected?.english?.every(note => memory.entries.some(item => item.text === note))).toBe(true);
});

test.each([
  ['记住我对蒙德旧史感兴趣。', { action: 'save', kind: 'interest', text: '我对蒙德旧史感兴趣。' }],
  ['以后讲词汇先给原句。', { action: 'save', kind: 'english', text: '讲词汇先给原句' }],
  ['以后都这样教我', { action: 'save', kind: 'english', text: '' }],
  ['忘掉我对温迪的兴趣', { action: 'delete', kind: 'interest', text: '温迪' }],
  ['帮我解释温迪的英语台词', null],
  ['以后怎么学英语？', null],
])('classifies %s only as a draft for confirmation', (question, expected) => {
  expect(readStoryMemoryCommand(question as string)).toEqual(expected);
});
