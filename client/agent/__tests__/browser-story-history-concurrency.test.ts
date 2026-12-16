jest.mock('react-native', () => ({ Platform: { OS: 'web' } }), { virtual: true });
jest.mock('../../lib/web-sqlite', () => {
  const { DatabaseSync } = jest.requireActual('node:sqlite');
  const database = new DatabaseSync(':memory:');
  return { database, openStoryDatabaseAsync: async () => ({
    execAsync: async (sql: string) => database.exec(sql),
    getFirstAsync: async (sql: string, ...values: unknown[]) => database.prepare(sql).get(...values) ?? null,
    getAllAsync: async (sql: string, ...values: unknown[]) => database.prepare(sql).all(...values),
    runAsync: async (sql: string, ...values: unknown[]) => database.prepare(sql).run(...values),
    withTransactionAsync: async (operation: () => Promise<void>) => {
      database.exec('BEGIN');
      try { await operation(); database.exec('COMMIT'); }
      catch (error) { database.exec('ROLLBACK'); throw error; }
    },
  }) };
});

import {
  readStoryScopePreference, saveStoryScopePreference,
  appendStoryTurn, assertStoryThreadCurrent, listStoryThreadPage, readStoryPreference, readStoryThread,
  removeStoryThread, saveStoryPreference, StoryHistoryConflictError, StoryPreferenceConflictError,
  readStoryContext, resolveStoryThread, clearStoryDiagnostics, readStoryDiagnostics, readStoryDiagnosticStats,
  STORY_DIAGNOSTIC_LIMITS, STORY_TURN_PAGE_SIZE, STORY_THREAD_PAGE_SIZE,
} from '../browser-story-history.web';
import { storyDiagnosticSchema } from '../story-diagnostics.web';
import type { StoryTurn } from '../story-agent';

const database = jest.requireMock('../../lib/web-sqlite').database;
const turn: StoryTurn = {
  question: 'What did the Traveler gain?', reply: 'Anemo.', status: 'complete', scopeKey: 'attached',
  tools: [], requests: [], provider: 'AMD Radeon', model: 'DeepSeek-V4.1-Flash',
};

function save(account: string, request: string, expected: number | null, payload = turn) {
  return appendStoryTurn(account, 'thread', request, { kind: 'attached' }, null, payload, expected);
}

afterEach(() => { jest.restoreAllMocks(); });
afterAll(() => database.close());

test('following latest survives reload and a stale tab cannot overwrite the new range', async () => {
  const account = 'follow-latest';
  const updatedAt = await save(account, 'first', null);
  const fixed = { through: '7.2.0', acknowledgedLatest: '7.3.0' };
  const auto = { through: '7.3.0', acknowledgedLatest: '7.3.0', followLatest: true as const };
  const scope = { kind: 'version' as const, through: auto.through, followLatest: true as const };
  const current = { id: 'thread', updatedAt, scope, anchor: null };
  await saveStoryScopePreference(account, auto, current);
  await expect(saveStoryScopePreference(account, fixed, current)).rejects.toThrow(StoryHistoryConflictError);
  expect(await readStoryScopePreference(account)).toEqual(auto);
  expect(await readStoryScopePreference('other-account')).toBeNull();
  const record = await readStoryThread(account, 'thread');
  expect(record.scope).toEqual(scope);
  await saveStoryScopePreference(account, fixed, {
    ...current, updatedAt: record.updatedAt, scope: { kind: 'version', through: fixed.through },
  });
  expect(await readStoryScopePreference(account)).toEqual(fixed);
  expect((await readStoryThread(account, 'thread')).scope).toEqual({ kind: 'version', through: '7.2.0' });
});

test('a deleted conversation cannot be resent or resurrected by a late answer from another tab', async () => {
  await assertStoryThreadCurrent('deleted', 'thread', null);
  const initial = await save('deleted', 'first', null);
  await assertStoryThreadCurrent('deleted', 'thread', initial);
  await expect(assertStoryThreadCurrent('deleted', 'thread', null)).rejects.toBeInstanceOf(StoryHistoryConflictError);
  await expect(save('deleted', 'collision', null)).rejects.toBeInstanceOf(StoryHistoryConflictError);
  await removeStoryThread('deleted', 'thread', initial);
  await expect(assertStoryThreadCurrent('deleted', 'thread', initial)).rejects.toBeInstanceOf(StoryHistoryConflictError);
  await expect(save('deleted', 'late', initial)).rejects.toBeInstanceOf(StoryHistoryConflictError);
  await expect(readStoryThread('deleted', 'thread')).rejects.toBeInstanceOf(StoryHistoryConflictError);
  expect(await listStoryThreadPage('deleted')).toEqual({ threads: [], hasMore: false });
  expect(database.prepare('SELECT request_id FROM story_turns WHERE account = ?').all('deleted')).toEqual([]);
});

test('two tabs retrying one failure cannot replace a successful answer or delete the newer history', async () => {
  const now = jest.spyOn(Date, 'now').mockReturnValue(1000);
  const failed = { ...turn, reply: '', status: 'failed' as const, error: 'timeout' };
  const initial = await save('retry', 'r1', null, failed);
  const otherTab = await readStoryThread('retry', 'thread');
  const afterRetry = await save('retry', 'r1', initial);
  expect(afterRetry).toBe(initial + 1);
  await expect(save('retry', 'r1', otherTab.updatedAt, failed)).rejects.toBeInstanceOf(StoryHistoryConflictError);
  await expect(removeStoryThread('retry', 'thread', initial)).rejects.toBeInstanceOf(StoryHistoryConflictError);
  await expect(assertStoryThreadCurrent('retry', 'thread', initial)).rejects.toBeInstanceOf(StoryHistoryConflictError);
  now.mockReturnValue(900);
  const next = await save('retry', 'r2', afterRetry, { ...turn, question: 'Why?' });
  expect(next).toBe(afterRetry + 1);
  const history = await readStoryThread('retry', 'thread');
  expect(history.updatedAt).toBe(next);
  expect(history.turns.map(item => [item.id, item.status])).toEqual([['r1', 'complete'], ['r2', 'complete']]);
  expect((await listStoryThreadPage('retry')).threads).toEqual([{ id: 'thread', title: turn.question, updatedAt: next }]);
});

test('a failed turn insert rolls back the claimed thread revision and permits a local save retry', async () => {
  const initial = await save('rollback', 'r1', null);
  database.exec(`
    CREATE TRIGGER reject_turn BEFORE INSERT ON story_turns
    WHEN NEW.account = 'rollback' BEGIN SELECT RAISE(ABORT, 'write interrupted'); END;
  `);
  try {
    await expect(save('rollback', 'r2', initial)).rejects.toThrow('write interrupted');
    await assertStoryThreadCurrent('rollback', 'thread', initial);
    expect((await readStoryThread('rollback', 'thread')).turns).toHaveLength(1);
  } finally { database.exec('DROP TRIGGER reject_turn'); }
  expect(await save('rollback', 'r2', initial)).toBeGreaterThan(initial);
});

test('a stale preference draft cannot overwrite another tab’s edits or restore a cleared preference', async () => {
  expect(await readStoryPreference('preferences')).toBe('');
  await saveStoryPreference('preferences', 'Keep it short.', '');
  await expect(saveStoryPreference('preferences', 'Old draft', '')).rejects.toBeInstanceOf(StoryPreferenceConflictError);
  await saveStoryPreference('preferences', '', 'Keep it short.');
  await expect(saveStoryPreference('preferences', 'Stale', 'Keep it short.')).rejects.toBeInstanceOf(StoryPreferenceConflictError);
  expect(await readStoryPreference('preferences')).toBe('');
  await saveStoryPreference('preferences', 'Explain in English.', '');
  expect(await readStoryPreference('preferences')).toBe('Explain in English.');
  expect(await readStoryPreference('another-account')).toBe('');
});

const details = {
  tools: [{ name: 'search', input: '{"query":"wind"}', output: '风元素', status: 'ok' as const }],
  requests: [[{ role: 'user' as const, content: 'What is Anemo?' }]],
};
const richTurn: StoryTurn = {
  ...turn, ...details,
  sources: [{ id: 'd1', itemId: 'line-1', dialogId: 123, questId: 353, title: '异常的权柄', version: '≤1.4.0', speaker: '派蒙', zh: '风元素', en: 'Anemo' }],
  usage: {
    inputTokens: 12, outputTokens: 5, cacheHitInputTokens: 4, reportedRequests: 1, unreportedRequests: 0,
    localCacheHits: 0, deduplicatedRequests: 0, estimatedCost: { unit: 'pts', minimum: 0.01, maximum: 0.01, pricedRequests: 1 },
  },
};

test('a page contains only lightweight data and an account can clear its own diagnostics independently', async () => {
  const account = 'clear';
  const revision = await save(account, 'r', null, richTurn);
  const other = await save('other', 'r', null, richTurn);
  const before = await readStoryThread(account, 'thread');
  expect(before.turns[0]).toEqual({ ...richTurn, id: 'r', tools: [], requests: [] });
  expect(database.prepare('SELECT payload FROM story_turns WHERE account = ?').get(account).payload).not.toContain('What is Anemo?');
  expect(await readStoryDiagnostics(account, 'thread', 'r')).toEqual(details);
  expect(await readStoryDiagnosticStats(account)).toEqual({
    count: 1, bytes: new TextEncoder().encode(JSON.stringify(details)).byteLength,
  });
  await clearStoryDiagnostics(account);
  expect(await readStoryDiagnosticStats(account)).toEqual({ count: 0, bytes: 0 });
  expect(await readStoryDiagnostics(account, 'thread', 'r')).toBeNull();
  expect(await readStoryThread(account, 'thread')).toEqual(before);
  await assertStoryThreadCurrent(account, 'thread', revision);
  expect(await readStoryDiagnostics('other', 'thread', 'r')).toEqual(details);
  await removeStoryThread('other', 'thread', other);
  expect(await readStoryDiagnosticStats('other')).toEqual({ count: 0, bytes: 0 });
});

test('retention is by saved time, UTF-8 bytes and account, without deleting conversations', async () => {
  const account = 'limits';
  const clock = jest.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000);
  let revision: number | null = null;
  for (let i = 0; i <= STORY_DIAGNOSTIC_LIMITS.turns; i++) {
    revision = await save(account, 'step' + i, revision, richTurn);
  }
  expect((await readStoryDiagnosticStats(account)).count).toBe(100);
  expect(await readStoryDiagnostics(account, 'thread', 'step0')).toBeNull();
  expect(await readStoryDiagnostics(account, 'thread', 'step1')).toEqual(details);

  const large = { ...turn, requests: [[{ role: 'user' as const, content: '风'.repeat(900_000) }]] };
  revision = await save(account, 'first-large', revision, large);
  revision = await save(account, 'second-large', revision, large);
  const stats = await readStoryDiagnosticStats(account);
  expect(stats.count).toBe(1);
  expect(stats.bytes).toBeGreaterThan(2_700_000);
  expect(stats.bytes).toBeLessThanOrEqual(STORY_DIAGNOSTIC_LIMITS.bytes);
  expect(await readStoryDiagnostics(account, 'thread', 'first-large')).toBeNull();
  revision = await save(account, 'oversize', revision, { ...large, requests: [...large.requests, ...large.requests] });
  expect(await readStoryDiagnostics(account, 'thread', 'oversize')).toBeNull();
  expect(await readStoryDiagnosticStats(account)).toEqual(stats);
  clock.mockReturnValue(1_800_000_000_000 + 7 * 86_400_000);
  expect(await readStoryDiagnosticStats(account)).toEqual({ count: 0, bytes: 0 });
  expect((await readStoryThread(account, 'thread')).turns.at(-1)?.id).toBe('oversize');
  expect(database.prepare('SELECT COUNT(*) AS turns FROM story_turns WHERE account = ?').get(account).turns).toBe(104);
});

test('keyset pages, failed turns and retry positions do not change the four-message story context', async () => {
  const account = 'pages';
  let revision: number | null = null;
  for (let i = 0; i < 5; i++) revision = await save(account, 'old' + i, revision);
  const failed = { ...richTurn, status: 'failed' as const, reply: '', error: 'timeout' };
  for (let i = 0; i < STORY_TURN_PAGE_SIZE; i++) revision = await save(account, 'f' + i, revision, failed);
  revision = await save(account, 'unrelated', revision, { ...turn, anchorItemId: 'other' });
  revision = await save(account, 'latest', revision);
  const newest = await readStoryThread(account, 'thread');
  expect(newest.turns).toHaveLength(20);
  expect(newest.turns.at(-1)?.id).toBe('latest');
  const cursor = { beforePosition: newest.beforePosition!, expectedUpdatedAt: newest.updatedAt };
  const earliest = await readStoryThread(account, 'thread', cursor);
  expect(earliest.beforePosition).toBeNull();
  expect(earliest.turns.map(t => t.id)).toEqual(['old0', 'old1', 'old2', 'old3', 'old4', 'f0', 'f1']);
  expect((await readStoryContext(account, 'thread', revision, turn)).map(t => t.id)).toEqual(['old2', 'old3', 'old4', 'latest']);
  expect((await readStoryContext(account, 'thread', revision, turn, 'f0')).map(t => t.id)).toEqual(['old1', 'old2', 'old3', 'old4']);
  await expect(readStoryContext(account, 'thread', revision, turn, 'latest')).rejects.toBeInstanceOf(StoryHistoryConflictError);
  const retried = await save(account, 'f0', revision, turn);
  expect(await readStoryDiagnostics(account, 'thread', 'f0')).toBeNull();
  expect((await readStoryContext(account, 'thread', retried, turn)).map(t => t.id)).toEqual(['old3', 'old4', 'f0', 'latest']);
  await expect(readStoryThread(account, 'thread', cursor)).rejects.toBeInstanceOf(StoryHistoryConflictError);
  await expect(readStoryContext(account, 'thread', revision, turn)).rejects.toBeInstanceOf(StoryHistoryConflictError);
  expect(await readStoryContext(account, 'new-id', null, turn)).toEqual([]);
});

const practice = {
  questId: 353, questionId: 'q1', questTitle: '异常的权柄', question: 'What power is this?', reference: 'Anemo.',
  evidence: ['Paimon: The power of Anemo.'],
};

test('practice context keeps exactly the two earlier successful answers to this question', async () => {
  const threadId = 'practice:353:q1:test';
  const item = { ...turn, scopeKey: 'practice:353:q1', practice };
  let revision: number | null = null;
  for (let i = 0; i < 25; i++) {
    const payload = i < 3 || i === 24 ? item : { ...item, status: 'failed' as const, error: 'timeout', reply: '' };
    revision = await appendStoryTurn('practice', threadId, 'r' + i, { kind: 'attached' }, null, payload, revision);
  }
  expect((await readStoryContext('practice', threadId, revision, item, 'r23')).map(t => t.id)).toEqual(['r1', 'r2']);
  expect((await readStoryContext('practice', threadId, revision, item)).map(t => t.id)).toEqual(['r2', 'r24']);
});

test('thread directory handles tied timestamps and resolves routes outside the first page', async () => {
  const account = 'directory';
  jest.spyOn(Date, 'now').mockReturnValue(1000);
  const practiceId = 'practice:353:q1:a';
  await appendStoryTurn(account, practiceId, 'r', { kind: 'attached' }, null, { ...turn, practice }, null);
  for (let i = 0; i < STORY_THREAD_PAGE_SIZE; i++) {
    await appendStoryTurn(account, 'z' + String(i).padStart(2, '0'), 'r', { kind: 'attached' }, null, turn, null);
  }
  const first = await listStoryThreadPage(account);
  expect(first.hasMore).toBe(true);
  expect(first.threads).toHaveLength(30);
  expect(first.threads[0].id).toBe('z29');
  const last = await listStoryThreadPage(account, first.threads.at(-1));
  expect(last.hasMore).toBe(false);
  expect(last.threads.map(t => t.id)).toEqual([practiceId]);
  expect(await resolveStoryThread(account)).toBe('z29');
  expect(await resolveStoryThread(account, practice)).toBe(practiceId);
  expect(await resolveStoryThread(account, practice, 'new')).toBeUndefined();
  expect(await resolveStoryThread(account, undefined, 'z00')).toBe('z00');
  await expect(resolveStoryThread(account, undefined, practiceId)).rejects.toThrow('与题目不匹配');
  await expect(resolveStoryThread('another', practice, practiceId)).rejects.toThrow('已删除');
});

test('legacy history remains readable during an interrupted migration and resumes at the last committed batch', async () => {
  const account = 'legacy';
  const now = Date.now();
  await listStoryThreadPage(account);
  database.exec('DROP TRIGGER story_split_INSERT; DROP TRIGGER story_split_UPDATE;');
  database.prepare(`
    INSERT INTO story_threads(account,id,title,updated_at,scope,anchor)
    VALUES (?, 'thread', 'Legacy', ?, '{"kind":"attached"}', NULL)
  `).run(account, now);
  const insert = database.prepare("INSERT INTO story_turns(account,thread_id,request_id,payload) VALUES (?, 'thread', ?, ?)");
  for (let i = 0; i < 10; i++) {
    const updatedAt = i === 2 ? now - 8 * 86_400_000 : i === 3 ? undefined : now;
    insert.run(account, 'r' + i, JSON.stringify({ ...richTurn, id: 'payload-id', updatedAt }));
  }
  // Reopen a DB with the original inline records and no migration marker.
  database.exec('DELETE FROM story_diagnostic_migration');
  database.exec(storyDiagnosticSchema);
  const original = await readStoryThread(account, 'thread');
  expect(original.turns[0]).toEqual({ ...richTurn, id: 'r0', updatedAt: now, tools: [], requests: [] });
  const inline = (request: string) => JSON.parse(database.prepare(
    'SELECT payload FROM story_turns WHERE account = ? AND request_id = ?',
  ).get(account, request).payload).requests;
  expect(inline('r9')).toEqual(details.requests);
  database.exec(`
    CREATE TRIGGER reject_legacy BEFORE UPDATE OF payload ON story_turns
    WHEN OLD.account = 'legacy' AND OLD.request_id = 'r0' BEGIN SELECT RAISE(ABORT, 'migration interrupted'); END;
  `);
  try {
    await expect(readStoryDiagnosticStats(account)).rejects.toThrow('migration interrupted');
    expect(inline('r9')).toEqual([]);
    expect(inline('r1')).toEqual(details.requests);
    expect(await readStoryThread(account, 'thread')).toEqual(original);
    expect(database.prepare('SELECT COUNT(*) AS n FROM story_diagnostics WHERE account = ?').get(account).n).toBe(7);
  } finally { database.exec('DROP TRIGGER reject_legacy'); }

  expect((await readStoryDiagnosticStats(account)).count).toBe(9);
  expect(inline('r1')).toEqual([]);
  expect(await readStoryDiagnostics(account, 'thread', 'r1')).toEqual(details);
  expect(await readStoryDiagnostics(account, 'thread', 'r2')).toBeNull();
  expect(await readStoryDiagnostics(account, 'thread', 'r3')).toEqual(details);
  await clearStoryDiagnostics(account);
  database.exec(storyDiagnosticSchema);
  expect(await readStoryDiagnostics(account, 'thread', 'r1')).toBeNull();
  expect(await readStoryThread(account, 'thread')).toEqual(original);
  await assertStoryThreadCurrent(account, 'thread', now);
});

test('a diagnostic write error rolls back the retried turn, its original details and the revision together', async () => {
  const account = 'rollback-details';
  const failed = { ...richTurn, status: 'failed' as const, reply: '', error: 'timeout' };
  const revision = await save(account, 'r', null, failed);
  database.exec(`
    CREATE TRIGGER reject_details BEFORE INSERT ON story_diagnostics
    WHEN NEW.account = 'rollback-details' BEGIN SELECT RAISE(ABORT, 'details interrupted'); END;
  `);
  try {
    await expect(save(account, 'r', revision, { ...richTurn, requests: [] })).rejects.toThrow('details interrupted');
    await assertStoryThreadCurrent(account, 'thread', revision);
    expect((await readStoryThread(account, 'thread')).turns[0].status).toBe('failed');
    expect(await readStoryDiagnostics(account, 'thread', 'r')).toEqual(details);
  } finally { database.exec('DROP TRIGGER reject_details'); }
  await save(account, 'r', revision, { ...richTurn, requests: [] });
  expect((await readStoryThread(account, 'thread')).turns[0].status).toBe('complete');
  expect(await readStoryDiagnostics(account, 'thread', 'r')).toEqual({ ...details, requests: [] });
});

test('an older tab writing inline after migration cannot reintroduce heavy history or evade clearing', async () => {
  const account = 'mixed-tabs';
  await save(account, 'initial', null, turn);
  await clearStoryDiagnostics(account);
  database.prepare("INSERT INTO story_turns(account,thread_id,request_id,payload) VALUES (?, 'thread', 'old-tab', ?)")
    .run(account, JSON.stringify(richTurn));
  expect((await readStoryThread(account, 'thread')).turns.at(-1)).toEqual({ ...richTurn, id: 'old-tab', tools: [], requests: [] });
  expect(await readStoryDiagnostics(account, 'thread', 'old-tab')).toEqual(details);
  expect(await readStoryDiagnosticStats(account)).toEqual({
    count: 1, bytes: new TextEncoder().encode(JSON.stringify(details)).byteLength,
  });
  const retry = database.prepare("UPDATE story_turns SET payload = ? WHERE account = ? AND request_id = 'old-tab'");
  retry.run(JSON.stringify({ ...richTurn, tools: [] }), account);
  expect(await readStoryDiagnostics(account, 'thread', 'old-tab')).toEqual({ ...details, tools: [] });
  retry.run(JSON.stringify(turn), account);
  expect(await readStoryDiagnostics(account, 'thread', 'old-tab')).toBeNull();
  retry.run(JSON.stringify(richTurn), account);
  expect(await readStoryDiagnostics(account, 'thread', 'old-tab')).toEqual(details);
  await clearStoryDiagnostics(account);
  expect(await readStoryDiagnostics(account, 'thread', 'old-tab')).toBeNull();
  expect((await readStoryThread(account, 'thread')).turns.at(-1)?.reply).toBe(richTurn.reply);
});
