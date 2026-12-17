import type { SQLiteDatabase } from 'expo-sqlite';
import type { StoryTurn } from './story-agent';
import { withPlatformTransactionAsync } from '../lib/sqlite-transaction';

export const STORY_DIAGNOSTIC_LIMITS = { days: 7, turns: 100, bytes: 5 * 1024 * 1024 } as const;
const lifetime = STORY_DIAGNOSTIC_LIMITS.days * 86_400_000;
const migrationBatchSize = 8;
type Diagnostics = Pick<StoryTurn, 'tools' | 'requests'>;

const sqliteNow = "CAST(strftime('%s','now') AS INTEGER) * 1000";
const compactPayload = "json_set(payload, '$.tools', json('[]'), '$.requests', json('[]'))";

// Keep legacy payloads in the SQLite worker, even while migrating. SQLite
// stores these databases as UTF-8, so length(BLOB) measures bytes, not text.
function copyInlineSql(position: '?' | 'NEW.position', time: '?' | typeof sqliteNow) {
  return `
    INSERT INTO story_diagnostics(position, account, saved_at, bytes, payload)
      SELECT position, account, ${time}, length(CAST(details AS BLOB)), details
      FROM (SELECT position, account, json_object('tools', json_extract(payload, '$.tools'),
        'requests', json_extract(payload, '$.requests')) AS details FROM story_turns WHERE position = ${position})
      WHERE length(CAST(details AS BLOB)) <= ${STORY_DIAGNOSTIC_LIMITS.bytes}`;
}

// Only small indexed metadata participates in retention, never the traces.
function retentionSql(account: '?' | 'NEW.account', expiry: string) {
  return `
    DELETE FROM story_diagnostics WHERE position IN (
      SELECT position FROM (
        SELECT position, saved_at, row_number() OVER newest AS ordinal, sum(bytes) OVER newest AS used
        FROM story_diagnostics WHERE account = ${account}
        WINDOW newest AS (ORDER BY saved_at DESC, position DESC)
      ) WHERE saved_at <= ${expiry} OR ordinal > ${STORY_DIAGNOSTIC_LIMITS.turns} OR used > ${STORY_DIAGNOSTIC_LIMITS.bytes}
    )`;
}

// A pre-upgrade tab can still append/retry an inline turn after the one-off
// cursor has passed it. Split just that write in the old tab's transaction.
function inlineWriterTrigger(event: 'INSERT' | 'UPDATE') {
  return `
    CREATE TRIGGER IF NOT EXISTS story_split_${event} AFTER ${event} ON story_turns
    WHEN json_type(NEW.payload, '$.tools') = 'array' AND json_type(NEW.payload, '$.requests') = 'array'
      AND (json_array_length(NEW.payload, '$.tools') OR json_array_length(NEW.payload, '$.requests'))
    BEGIN
      DELETE FROM story_diagnostics WHERE position = NEW.position;
      ${copyInlineSql('NEW.position', sqliteNow)};
      UPDATE story_turns SET payload = ${compactPayload} WHERE position = NEW.position;
      ${retentionSql('NEW.account', sqliteNow + ' - ' + lifetime)};
    END;`;
}

// Position is an immutable AUTOINCREMENT key. The companion table and cursor
// live in the same database as the turns, independently of the old Web VFS
// migration. MAX(position) is a primary-key lookup, not a payload scan.
export const storyDiagnosticSchema = `
  CREATE TABLE IF NOT EXISTS story_diagnostics (
    position INTEGER PRIMARY KEY, account TEXT NOT NULL, saved_at INTEGER NOT NULL,
    bytes INTEGER NOT NULL, payload TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS story_diagnostics_recency ON story_diagnostics(account, saved_at DESC, position DESC, bytes);
  DELETE FROM story_diagnostics WHERE saved_at <= ${sqliteNow} - ${lifetime};
  ${inlineWriterTrigger('INSERT')}
  ${inlineWriterTrigger('UPDATE')}
  CREATE TRIGGER IF NOT EXISTS story_invalidate_diagnostics BEFORE UPDATE OF payload ON story_turns
    WHEN json_array_length(OLD.payload, '$.tools') = 0 AND json_array_length(OLD.payload, '$.requests') = 0
    BEGIN DELETE FROM story_diagnostics WHERE position = OLD.position; END;
  CREATE TABLE IF NOT EXISTS story_diagnostic_migration (
    id INTEGER PRIMARY KEY CHECK (id = 1), through_position INTEGER NOT NULL
  );
  INSERT OR IGNORE INTO story_diagnostic_migration(id, through_position)
    SELECT 1, COALESCE(MAX(position), 0) FROM story_turns;
  CREATE TRIGGER IF NOT EXISTS story_cleanup_diagnostics AFTER DELETE ON story_turns BEGIN
    DELETE FROM story_diagnostics WHERE position = OLD.position;
  END;
`;

// Legacy rows may still contain the original inline arrays while conversion
// is running. Never send those arrays across the SQLite worker boundary when
// reading history or prompt context. Invalid fields must still fail validation.
export const lightTurnProjection = `
  position, request_id,
  CASE WHEN position <= (SELECT through_position FROM story_diagnostic_migration WHERE id = 1)
    AND json_type(payload, '$.tools') = 'array' AND json_type(payload, '$.requests') = 'array'
    THEN ${compactPayload}
    ELSE payload END AS payload`;

function validateDiagnostics(value: Diagnostics) {
  if (!Array.isArray(value?.tools) || !Array.isArray(value?.requests)) {
    throw new Error('无法读取对话的处理记录，原始数据已保留。');
  }
  return { tools: value.tools, requests: value.requests };
}

export async function pruneDiagnostics(db: SQLiteDatabase, account: string) {
  await db.runAsync(retentionSql('?', '?'), account, Date.now() - lifetime);
}

export async function saveTurnDiagnostics(db: SQLiteDatabase, account: string, id: string, requestId: string, turn: StoryTurn) {
  const details = validateDiagnostics(turn);
  const payload = JSON.stringify(details);
  const bytes = new TextEncoder().encode(payload).byteLength;
  // An oversized response must not evict every other turn. The trigger also
  // invalidates the previous attempt when a retry has no replacement details.
  if ((details.tools.length || details.requests.length) && bytes <= STORY_DIAGNOSTIC_LIMITS.bytes) {
    const write = await db.runAsync(`
      INSERT INTO story_diagnostics(position, account, saved_at, bytes, payload)
        SELECT position, account, ?, ?, ? FROM story_turns WHERE account = ? AND thread_id = ? AND request_id = ?
    `, Date.now(), bytes, payload, account, id, requestId);
    if (write.changes !== 1) throw new Error('未找到刚刚保存的对话记录，请重试。');
  }
  await pruneDiagnostics(db, account);
}

export async function loadTurnDiagnostics(db: SQLiteDatabase, account: string, threadId: string, requestId: string) {
  await pruneDiagnostics(db, account);
  const row = await db.getFirstAsync<{ payload: string }>(`
    SELECT d.payload FROM story_turns AS t JOIN story_diagnostics AS d ON t.position = d.position AND d.account = t.account
    WHERE t.account = ? AND t.thread_id = ? AND t.request_id = ?
  `, account, threadId, requestId);
  return row ? validateDiagnostics(JSON.parse(row.payload)) : null;
}

type LegacyRow = {
  position: number; account: string; valid: number; hasDetails: number; savedAt: number;
};

// Each transaction advances the cursor with its writes. A failed batch can
// always retry without discarding the original turn or replaying newer turns.
export async function migrateDiagnosticBatch(db: SQLiteDatabase): Promise<boolean> {
  const cursor = await db.getFirstAsync<{ through: number }>(
    'SELECT through_position AS through FROM story_diagnostic_migration WHERE id = 1',
  );
  if (!cursor || !Number.isSafeInteger(cursor.through) || cursor.through < 0) {
    throw new Error('无法读取旧版对话迁移进度，原始数据已保留。');
  }
  if (cursor.through === 0) return false;
  let more = true;
  await withPlatformTransactionAsync(db, async txn => {
    // Obtain a write lock before reading rows. Another tab may have won.
    const claimed = await txn.runAsync(
      'UPDATE story_diagnostic_migration SET through_position = 0 WHERE id = 1 AND through_position = ?', cursor.through,
    );
    if (claimed.changes !== 1) return;
    const rows = await txn.getAllAsync<LegacyRow>(`
      SELECT t.position, t.account,
        json_type(t.payload, '$.tools') = 'array' AND json_type(t.payload, '$.requests') = 'array' AS valid,
        json_array_length(t.payload, '$.tools') OR json_array_length(t.payload, '$.requests') AS hasDetails,
        COALESCE(json_extract(t.payload, '$.updatedAt'), json_extract(t.payload, '$.createdAt'), h.updated_at) AS savedAt
      FROM story_turns AS t LEFT JOIN story_threads AS h ON h.account = t.account AND h.id = t.thread_id
      WHERE t.position <= ? ORDER BY t.position DESC LIMIT ?
    `, cursor.through, migrationBatchSize);
    const accounts = new Set<string>();
    for (const row of rows) {
      if (!row.valid) throw new Error('无法读取对话的处理记录，原始数据已保留。');
      // Empty arrays also mark a turn retried by the current build before
      // its legacy batch ran. Leave its already-separated diagnostics alone.
      if (!row.hasDetails) continue;
      // Earliest debug builds dated only the containing thread.
      if (!Number.isSafeInteger(row.savedAt) || row.savedAt < 0) throw new Error('旧版对话时间无效，原始数据已保留。');
      if (row.savedAt > Date.now() - lifetime) {
        await txn.runAsync(copyInlineSql('?', '?'), row.savedAt, row.position);
      }
      const write = await txn.runAsync(`
        UPDATE story_turns SET payload = ${compactPayload}
        WHERE position = ?
      `, row.position);
      if (write.changes !== 1) throw new Error('旧版对话拆分失败，原始数据已保留。');
      accounts.add(row.account);
    }
    for (const account of accounts) await pruneDiagnostics(txn, account);
    const through = rows.length < migrationBatchSize ? 0 : rows[rows.length - 1].position - 1;
    if (through) await txn.runAsync('UPDATE story_diagnostic_migration SET through_position = ? WHERE id = 1', through);
    more = through > 0;
  });
  return more;
}
