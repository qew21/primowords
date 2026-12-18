import {
  deleteDatabaseAsync,
  openDatabaseAsync,
  type SQLiteDatabase,
  type SQLiteOpenOptions,
} from 'expo-sqlite';
import { Platform } from 'react-native';

type WebSQLiteOpenOptions = SQLiteOpenOptions & {
  enableMultiTabSupport?: boolean;
  closeVfsWhenIdle?: boolean;
};

const DATABASES_TO_MIGRATE = ['study-sync-v1.db', 'reading-progress-v1.db'] as const;
const MIGRATION_KEY = 'custom-anki:web-sqlite-vfs-migration-v1';
const MIGRATION_LOCK = 'custom-anki:web-sqlite-vfs-migration-v1';
const MIGRATION_PROBE_DATABASE = 'custom-anki-vfs-migration-probe.db';
const MIGRATION_VERSION = 'complete';
const MULTI_TAB_OPTIONS = { enableMultiTabSupport: true } as WebSQLiteOpenOptions;
const LEGACY_OPTIONS = { closeVfsWhenIdle: true } as WebSQLiteOpenOptions;

type SQLiteValue = string | number | Uint8Array | null;
type LegacyTableSnapshot = { name: string; createSql: string; columns: string[]; rows: SQLiteValue[][] };
type LegacyDatabaseSnapshot = {
  tables: LegacyTableSnapshot[];
  otherSchema: string[];
  sequences: Array<{ name: string; seq: number }>;
  userVersion: number;
  applicationId: number;
};

let migrationPromise: Promise<void> | null = null;

function readMigrationMarker(): boolean {
  try {
    return globalThis.localStorage.getItem(MIGRATION_KEY) === MIGRATION_VERSION;
  } catch (error) {
    throw new Error(`无法读取本机数据库迁移状态，学习记录尚未打开。${error instanceof Error ? ` ${error.message}` : ''}`);
  }
}

function writeMigrationMarker(): void {
  try {
    globalThis.localStorage.setItem(MIGRATION_KEY, MIGRATION_VERSION);
  } catch (error) {
    throw new Error(`本机数据库已复制，但迁移状态无法保存；原始数据仍保留。${error instanceof Error ? ` ${error.message}` : ''}`);
  }
}

function getLockManager(): { request<T>(name: string, callback: () => Promise<T>): Promise<T> } {
  const locks = (globalThis.navigator as Navigator & { locks?: unknown }).locks as
    | { request<T>(name: string, options: { mode: 'exclusive' }, callback: () => Promise<T>): Promise<T> }
    | undefined;
  if (!locks) {
    throw new Error('当前浏览器缺少安全共享本机数据库所需的 Web Locks 支持，请更新浏览器后重试。');
  }
  return { request: (name, callback) => locks.request(name, { mode: 'exclusive' }, callback) };
}

function isLegacyHandleConflict(error: unknown): boolean {
  const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  return message.includes('NoModificationAllowedError');
}

function wait(milliseconds: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, milliseconds));
}

export class LegacyDatabaseBusyError extends Error {}

async function openLegacyDatabase(databaseName: string, attempts = 30): Promise<SQLiteDatabase> {
  let lastError: unknown;
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      return await openDatabaseAsync(databaseName, LEGACY_OPTIONS as SQLiteOpenOptions);
    } catch (error) {
      if (!isLegacyHandleConflict(error)) throw error;
      lastError = error;
      if (attempt + 1 < attempts) await wait(1000);
    }
  }
  throw new LegacyDatabaseBusyError(
    `旧版本机数据库仍被其他页面占用，迁移已安全暂停，原记录未修改。${lastError instanceof Error ? ` ${lastError.message}` : ''}`,
  );
}

async function initializeMultiTabVfs(): Promise<void> {
  const probe = await openDatabaseAsync(MIGRATION_PROBE_DATABASE, MULTI_TAB_OPTIONS as SQLiteOpenOptions);
  await probe.closeAsync();
  await deleteDatabaseAsync(MIGRATION_PROBE_DATABASE);
}

function quoteIdentifier(identifier: string): string {
  return `"${identifier.replaceAll('"', '""')}"`;
}

function snapshotValue(value: unknown, tableName: string, columnName: string): SQLiteValue {
  if (value === null || typeof value === 'string' || value instanceof Uint8Array) return value;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'number' && Number.isFinite(value)
    && (!Number.isInteger(value) || Number.isSafeInteger(value))) return value;
  throw new Error(`旧数据库表 ${tableName} 的字段 ${columnName} 含有无法迁移的数据类型；原始记录仍保留。`);
}

async function snapshotLegacyDatabase(database: SQLiteDatabase, databaseName: string): Promise<LegacyDatabaseSnapshot> {
  const integrity = await database.getFirstAsync<{ integrity_check: string }>('PRAGMA integrity_check');
  if (integrity?.integrity_check !== 'ok') {
    throw new Error(`旧数据库 ${databaseName} 完整性检查失败；原始记录仍保留。`);
  }

  const tableDefinitions = await database.getAllAsync<{ name: string; sql: string | null }>(
    "SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
  );
  const tables: LegacyTableSnapshot[] = [];
  for (const table of tableDefinitions) {
    if (!table.name || typeof table.sql !== 'string' || /^\s*CREATE\s+VIRTUAL\s+TABLE\b/iu.test(table.sql)) {
      throw new Error(`旧数据库 ${databaseName} 含有无法安全迁移的表定义；原始记录仍保留。`);
    }
    const quotedTableName = quoteIdentifier(table.name);
    const columnInfo = await database.getAllAsync<{ name: string }>(`PRAGMA table_info(${quotedTableName})`);
    const columns = columnInfo.map(column => column.name).filter(name => typeof name === 'string' && name.length > 0);
    if (columns.length === 0) throw new Error(`旧数据库 ${databaseName} 的表 ${table.name} 没有可迁移字段；原始记录仍保留。`);
    const quotedColumns = columns.map(quoteIdentifier).join(', ');
    const sourceRows = await database.getAllAsync<Record<string, unknown>>(
      `SELECT ${quotedColumns} FROM ${quotedTableName}`,
    );
    const rows = sourceRows.map(row => columns.map(column => {
      if (!Object.hasOwn(row, column)) {
        throw new Error(`旧数据库 ${databaseName} 的表 ${table.name} 缺少字段 ${column}；原始记录仍保留。`);
      }
      return snapshotValue(row[column], table.name, column);
    }));
    tables.push({ name: table.name, createSql: table.sql, columns, rows });
  }

  const schemaObjects = await database.getAllAsync<{ type: string; sql: string }>(
    "SELECT type, sql FROM sqlite_master WHERE type IN ('view', 'index', 'trigger') AND sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY CASE type WHEN 'view' THEN 1 WHEN 'index' THEN 2 ELSE 3 END, name",
  );
  const otherSchema = schemaObjects.map(item => item.sql);
  if (otherSchema.some(sql => typeof sql !== 'string' || !sql.trim())) {
    throw new Error(`旧数据库 ${databaseName} 含有无效索引或视图定义；原始记录仍保留。`);
  }

  const hasSequenceTable = await database.getFirstAsync<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'sqlite_sequence'",
  );
  const sequences = hasSequenceTable
    ? await database.getAllAsync<{ name: string; seq: number }>('SELECT name, seq FROM sqlite_sequence')
    : [];
  const userVersion = await database.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  const applicationId = await database.getFirstAsync<{ application_id: number }>('PRAGMA application_id');
  if (!userVersion || !applicationId
    || !Number.isSafeInteger(userVersion.user_version)
    || !Number.isSafeInteger(applicationId.application_id)) {
    throw new Error(`旧数据库 ${databaseName} 的 SQLite 元数据无效；原始记录仍保留。`);
  }

  return {
    tables,
    otherSchema,
    sequences: sequences.map(({ name, seq }) => ({ name, seq })),
    userVersion: userVersion.user_version,
    applicationId: applicationId.application_id,
  };
}

async function restoreLegacySnapshot(database: SQLiteDatabase, snapshot: LegacyDatabaseSnapshot): Promise<void> {
  await database.execAsync('PRAGMA foreign_keys = OFF');
  for (const table of snapshot.tables) await database.execAsync(table.createSql);

  for (const table of snapshot.tables) {
    const quotedTableName = quoteIdentifier(table.name);
    const quotedColumns = table.columns.map(quoteIdentifier).join(', ');
    const columnsPerRow = table.columns.length;
    const rowsPerInsert = Math.max(1, Math.floor(500 / columnsPerRow));
    for (let offset = 0; offset < table.rows.length; offset += rowsPerInsert) {
      const batch = table.rows.slice(offset, offset + rowsPerInsert);
      const placeholders = `(${table.columns.map(() => '?').join(', ')})`;
      const sql = `INSERT INTO ${quotedTableName} (${quotedColumns}) VALUES ${batch.map(() => placeholders).join(', ')}`;
      const values = batch.flat();
      await database.runAsync(sql, ...values);
    }
  }

  for (const sql of snapshot.otherSchema) await database.execAsync(sql);
  if (snapshot.sequences.length > 0) {
    for (const sequence of snapshot.sequences) {
      await database.runAsync('DELETE FROM sqlite_sequence WHERE name = ?', sequence.name);
      await database.runAsync('INSERT INTO sqlite_sequence (name, seq) VALUES (?, ?)', sequence.name, sequence.seq);
    }
  }
  await database.execAsync(`PRAGMA application_id = ${snapshot.applicationId}; PRAGMA user_version = ${snapshot.userVersion}`);
}

async function migrateLegacyDatabase(databaseName: string): Promise<void> {
  let legacyDatabase: SQLiteDatabase | null = null;
  let destinationDatabase: SQLiteDatabase | null = null;
  let snapshot: LegacyDatabaseSnapshot | null = null;
  let phase = '打开旧数据库';

  try {
    legacyDatabase = await openLegacyDatabase(databaseName);
    phase = '检查旧数据库结构';
    const schema = await legacyDatabase.getFirstAsync<{ table_count: number }>(
      "SELECT COUNT(*) AS table_count FROM sqlite_master WHERE type = 'table'",
    );
    if (typeof schema?.table_count !== 'number') {
      throw new Error(`无法确认旧数据库 ${databaseName} 的结构；原始记录已保留。`);
    }
    if (schema.table_count > 0) snapshot = await snapshotLegacyDatabase(legacyDatabase, databaseName);
  } catch (error) {
    throw new Error(`迁移 ${databaseName} 失败（${phase}）；原始记录仍保留。${error instanceof Error ? ` ${error.message}` : ''}`, { cause: error });
  } finally {
    if (legacyDatabase) await legacyDatabase.closeAsync();
  }

  // The old AccessHandlePool layout remains untouched as a recovery copy.
  // The destination uses a separate OPFS layout and is rebuilt from that copy
  // whenever a previous migration stopped before committing its marker.
  phase = '清理未完成的目标库';
  await deleteDatabaseAsync(databaseName);
  if (!snapshot) return;

  try {
    phase = '写入多标签目标库';
    destinationDatabase = await openDatabaseAsync(databaseName, MULTI_TAB_OPTIONS as SQLiteOpenOptions);
    await restoreLegacySnapshot(destinationDatabase, snapshot);
    phase = '校验多标签目标库';
    const check = await destinationDatabase.getFirstAsync<{ integrity_check: string }>('PRAGMA integrity_check');
    if (check?.integrity_check !== 'ok') {
      throw new Error(`新数据库 ${databaseName} 完整性校验失败；旧版副本仍保留。`);
    }
  } catch (error) {
    throw new Error(`迁移 ${databaseName} 失败（${phase}）；旧版副本仍保留。${error instanceof Error ? ` ${error.message}` : ''}`, { cause: error });
  } finally {
    if (destinationDatabase) await destinationDatabase.closeAsync();
  }
}

async function migrateLegacyDatabases(): Promise<void> {
  if (readMigrationMarker()) return;
  const locks = getLockManager();
  await locks.request(MIGRATION_LOCK, async () => {
    if (readMigrationMarker()) return;
    await initializeMultiTabVfs();
    for (const databaseName of DATABASES_TO_MIGRATE) {
      await migrateLegacyDatabase(databaseName);
    }
    writeMigrationMarker();
  });
}

async function ensureMultiTabDatabasesReady(): Promise<void> {
  if (Platform.OS !== 'web' || readMigrationMarker()) return;
  if (!migrationPromise) {
    migrationPromise = migrateLegacyDatabases().catch(error => {
      migrationPromise = null;
      throw error;
    });
  }
  await migrationPromise;
}

const BACKEND_KEY = 'custom-anki:web-sqlite-backend-v1';

// IndexedDB installations stay there after browser upgrades. Never treat a
// permission, quota, migration or SQLite failure as absence of OPFS support.
async function openWebStore(databaseName: string, openOpfs: () => Promise<SQLiteDatabase>) {
  const storage = globalThis.localStorage;
  const backend = storage.getItem(BACKEND_KEY);
  const migrated = storage.getItem(MIGRATION_KEY);
  if ((backend !== null && backend !== 'indexeddb' && backend !== 'opfs') ||
      (migrated !== null && migrated !== MIGRATION_VERSION) || (backend === 'indexeddb' && migrated)) {
    throw new Error('本机数据库标记异常，请保留浏览器站点数据并联系支持。');
  }
  if (backend !== 'indexeddb') {
    if (typeof navigator.storage?.getDirectory === 'function' && typeof navigator.locks?.request === 'function') {
      try {
        const db = await openOpfs();
        if (!backend && !readMigrationMarker()) storage.setItem(BACKEND_KEY, 'opfs');
        return db;
      } catch (error) {
        if (!/(^|: )ANKI_OPFS_UNSUPPORTED$/.test(String(error))) throw error;
      }
    }
    if (backend === 'opfs' || migrated || readMigrationMarker()) {
      throw new Error('此浏览器已有 OPFS 学习记录。请恢复原浏览器的文件存储支持或更新浏览器后重试，请勿清除站点数据。');
    }
  }
  const key = BACKEND_KEY + ':' + databaseName;
  const marker = storage.getItem(key);
  if (marker !== null && marker !== 'ready') throw new Error('本机学习数据库标记异常，请保留站点数据并联系支持。');
  try {
    const db = await openDatabaseAsync(databaseName, MULTI_TAB_OPTIONS, marker ? 'idb-use' : 'idb-new');
    try {
      if (!backend) {
        if (readMigrationMarker() || storage.getItem(BACKEND_KEY) === 'opfs') {
          throw new Error('其他窗口已打开 OPFS 学习记录，请关闭其他窗口后刷新。');
        }
        storage.setItem(BACKEND_KEY, 'indexeddb');
        console.info('[web-sqlite] OPFS unavailable, using IndexedDB');
      }
      if (!marker) storage.setItem(key, 'ready');
    } catch (error) {
      await db.closeAsync();
      throw error;
    }
    return db;
  } catch (error) {
    throw new Error('无法打开 IndexedDB，请允许站点存储并检查剩余空间后重试。' + String(error));
  }
}

export async function openAppDatabaseAsync(databaseName: string): Promise<SQLiteDatabase> {
  if (Platform.OS !== 'web') return openDatabaseAsync(databaseName);
  if (!DATABASES_TO_MIGRATE.includes(databaseName as (typeof DATABASES_TO_MIGRATE)[number])) {
    throw new Error(`Web SQLite 数据库 ${databaseName} 尚未加入本机数据迁移清单。`);
  }
  return openWebStore(databaseName, async () => {
    await ensureMultiTabDatabasesReady();
    return openDatabaseAsync(databaseName, MULTI_TAB_OPTIONS);
  });
}

// Optional stores have their own migration marker; do not replay the shared migration.
export async function openMigratedDatabase(databaseName: string, legacyName: string): Promise<SQLiteDatabase> {
  return openWebStore(databaseName, () => getLockManager().request(MIGRATION_LOCK, async () => {
    const db = await openDatabaseAsync(databaseName, MULTI_TAB_OPTIONS);
    try {
      const version = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
      if (version?.user_version === 1) return db;
      const schema = await db.getFirstAsync<{ count: number }>('SELECT COUNT(*) AS count FROM sqlite_master');
      if (version?.user_version !== 0 || schema?.count !== 0) {
        throw new Error('本机历史版本或结构异常，已保留现有数据。');
      }

      const name = legacyName;
      const legacy = await openLegacyDatabase(name, 3);
      try {
        const snapshot = await snapshotLegacyDatabase(legacy, name);
        if (snapshot.userVersion !== 0) throw new Error('旧版历史版本异常，已停止迁移。');
        await db.withTransactionAsync(async () => {
          await restoreLegacySnapshot(db, snapshot);
          const check = await db.getFirstAsync<{ integrity_check: string }>('PRAGMA integrity_check');
          if (check?.integrity_check !== 'ok') throw new Error('迁移后的历史校验失败，已保留旧版数据。');
          for (const table of snapshot.tables) {
            const rows = await db.getFirstAsync<{ count: number }>('SELECT COUNT(*) AS count FROM ' + quoteIdentifier(table.name));
            if (rows?.count !== table.rows.length) throw new Error('迁移后的历史记录数量不一致，已保留旧版数据。');
          }
          await db.execAsync('PRAGMA user_version = 1');
        });
      } finally {
        await legacy.closeAsync();
      }
      return db;
    } catch (error) {
      await db.closeAsync();
      throw error;
    }
  }));
}
