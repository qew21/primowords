import fs from 'node:fs/promises';
import { prepareIndexedDB } from './patch-indexeddb-vfs.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const workspaceRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const packageRoot = path.join(workspaceRoot, 'web', 'node_modules', 'expo-sqlite');
const packagePath = path.join(packageRoot, 'package.json');
const vfsPath = path.join(packageRoot, 'web', 'wa-sqlite', 'AccessHandlePoolVFS.js');
const workerPath = path.join(packageRoot, 'web', 'worker.ts');
const optionsPath = path.join(packageRoot, 'web', 'SQLiteOptions.ts');
const coopVfsSourcePath = path.join(workspaceRoot, 'scripts', 'vendor', 'expo-sqlite-web', 'OPFSCoopSyncVFS.js');
const coopVfsTargetPath = path.join(packageRoot, 'web', 'wa-sqlite', 'OPFSCoopSyncVFS.js');
const EXPECTED_EXPO_SQLITE_VERSION = '16.0.10';
const DEFAULT_CAPACITY = 16;

function replaceExactlyOnce(source, original, replacement, label) {
  const first = source.indexOf(original);
  if (first < 0 || source.indexOf(original, first + original.length) >= 0) {
    throw new Error(`Expo SQLite ${label} patch no longer matches the reviewed 16.0.10 source.`);
  }
  return source.slice(0, first) + replacement + source.slice(first + original.length);
}

export function patchSqliteWorkerOperationQueue(worker) {
  const originalHandler = 'self.onmessage = async (event: MessageEvent<SQLiteWorkerMessage>) => {';
  const queuedHandler = [
    '// wa-sqlite shares WASM result pointers and retryOps across connections.',
    'let sqliteOperationQueue = Promise.resolve();',
    '',
    originalHandler,
  ].join('\n');
  const originalDispatch = '    result = await handleMessageImpl(message);';
  const queuedDispatch = [
    '    const operation = sqliteOperationQueue.then(() => handleMessageImpl(message));',
    '    sqliteOperationQueue = operation.then(() => undefined, () => undefined);',
    '    result = await operation;',
  ].join('\n');
  if (worker.includes(queuedHandler) && (worker.includes(queuedDispatch) || worker.includes('// BEGIN custom-anki indexeddb'))) return worker;
  if (worker.includes('sqliteOperationQueue')) throw new Error('Expo SQLite worker operation queue patch is incomplete.');
  worker = replaceExactlyOnce(worker, originalHandler, queuedHandler, 'worker message queue');
  return replaceExactlyOnce(worker, originalDispatch, queuedDispatch, 'worker message dispatch');
}

// A story migration can run after reading progress is already open. Only
// legacy connections own the old handle pool, so do not wait for other VFSes.
const idlePoolCheck = 'dbEntity.openOptions.closeVfsWhenIdle && _vfs != null && !Array.from(databaseIdMap.values()).some(db => !db.openOptions.enableMultiTabSupport && db.databasePath !== ":memory:")';

async function prepareMultiTabVfs() {
  const installedWorker = (await fs.readFile(workerPath, 'utf8')).replace(/\r\n/g, '\n');
  let worker = patchSqliteWorkerOperationQueue(installedWorker);
  let options = (await fs.readFile(optionsPath, 'utf8')).replace(/\r\n/g, '\n');
  if (worker.includes('VFS_NAME_PERSISTENT_MULTI_TAB') && worker.includes('maybeInitPersistentVfsAsync')
    && options.includes('enableMultiTabSupport = false;') && options.includes('closeVfsWhenIdle = false;')) {
    if (!worker.includes(idlePoolCheck)) {
      worker = replaceExactlyOnce(worker, 'dbEntity.openOptions.closeVfsWhenIdle && databaseIdMap.size === 0 && _vfs != null',
        idlePoolCheck, 'legacy pool close with multi-tab connections');
    }
    await Promise.all([
      worker === installedWorker ? undefined : fs.writeFile(workerPath, worker, 'utf8'),
      fs.copyFile(coopVfsSourcePath, coopVfsTargetPath),
    ]);
    return;
  }

  options = replaceExactlyOnce(options,
    "import { type SQLiteOpenOptions } from '../src/NativeDatabase';\n",
    "import { type SQLiteOpenOptions } from '../src/NativeDatabase';\n\ntype ExtendedSQLiteOpenOptions = SQLiteOpenOptions & { enableMultiTabSupport?: boolean; closeVfsWhenIdle?: boolean };\n",
    'option type');
  options = replaceExactlyOnce(options,
    '  finalizeUnusedStatementsBeforeClosing = true;\n',
    '  finalizeUnusedStatementsBeforeClosing = true;\n  enableMultiTabSupport = false;\n  closeVfsWhenIdle = false;\n',
    'option fields');
  options = replaceExactlyOnce(options,
    '  constructor(optionsObject: SQLiteOpenOptions) {\n',
    '  constructor(optionsObject: ExtendedSQLiteOpenOptions) {\n',
    'option constructor');
  options = replaceExactlyOnce(options,
    '    this.finalizeUnusedStatementsBeforeClosing =\n      optionsObject.finalizeUnusedStatementsBeforeClosing ?? true;\n',
    '    this.finalizeUnusedStatementsBeforeClosing =\n      optionsObject.finalizeUnusedStatementsBeforeClosing ?? true;\n    this.enableMultiTabSupport = optionsObject.enableMultiTabSupport ?? false;\n    this.closeVfsWhenIdle = optionsObject.closeVfsWhenIdle ?? false;\n',
    'option constructor values');
  options = replaceExactlyOnce(options,
    '      this.useNewConnection === other.useNewConnection\n',
    '      this.useNewConnection === other.useNewConnection &&\n      this.enableMultiTabSupport === other.enableMultiTabSupport &&\n      this.closeVfsWhenIdle === other.closeVfsWhenIdle\n',
    'option equality');
  options = replaceExactlyOnce(options,
    '      useNewConnection: this.useNewConnection,\n',
    '      useNewConnection: this.useNewConnection,\n      enableMultiTabSupport: this.enableMultiTabSupport,\n      closeVfsWhenIdle: this.closeVfsWhenIdle,\n',
    'option serialization');

  worker = replaceExactlyOnce(worker,
    "import { AccessHandlePoolVFS } from './wa-sqlite/AccessHandlePoolVFS';\n",
    "import { AccessHandlePoolVFS } from './wa-sqlite/AccessHandlePoolVFS';\nimport { OPFSCoopSyncVFS } from './wa-sqlite/OPFSCoopSyncVFS';\n",
    'VFS import');
  worker = replaceExactlyOnce(worker,
    "const VFS_NAME_PERSISTENT = 'expo-sqlite';\nconst VFS_NAME_MEMORY = 'expo-sqlite-memfs';\n",
    "const VFS_NAME_PERSISTENT = 'expo-sqlite';\nconst VFS_NAME_PERSISTENT_MULTI_TAB = 'expo-sqlite-multitab';\nconst VFS_NAME_MEMORY = 'expo-sqlite-memfs';\n",
    'VFS names');
  worker = replaceExactlyOnce(worker,
    'let _sqlite3: SQLiteAPI | null = null;\nlet _vfs: AccessHandlePoolVFS | null = null;\nlet _vfsMemory: MemoryVFS | null = null;\n',
    'type PersistentVFS = AccessHandlePoolVFS | OPFSCoopSyncVFS;\n\nlet _sqlite3: SQLiteAPI | null = null;\nlet _vfs: AccessHandlePoolVFS | null = null;\nlet _vfsMultiTab: OPFSCoopSyncVFS | null = null;\nlet _vfsMemory: MemoryVFS | null = null;\nlet _wasmModulePromise: ReturnType<typeof WaSQLiteFactory> | null = null;\n',
    'VFS state');

  const closeStart = worker.indexOf('async function closeDatabase(');
  const closeEnd = worker.indexOf('\n\nasync function deleteDatabase(', closeStart);
  if (closeStart < 0 || closeEnd < 0) throw new Error('Expo SQLite closeDatabase patch target was not found.');
  worker = worker.slice(0, closeStart) + [
    'async function closeDatabase(nativeDatabaseId: number) {',
    '  maybeFinalizeAllStatements(nativeDatabaseId);',
    '  const { sqlite3 } = await maybeInitAsync();',
    '  const dbEntity = databaseIdMap.get(nativeDatabaseId);',
    '  if (dbEntity) {',
    '    databaseIdMap.delete(nativeDatabaseId);',
    '    await sqlite3.close(dbEntity.pointer);',
    `    if (${idlePoolCheck}) {`,
    '      await _vfs.close();',
    '      _vfs = null;',
    '    }',
    '  }',
    '}',
  ].join('\n') + worker.slice(closeEnd);

  const deleteStart = worker.indexOf('async function deleteDatabase(');
  const deleteEnd = worker.indexOf('\n\nasync function deserializeDatabase(', deleteStart);
  if (deleteStart < 0 || deleteEnd < 0) throw new Error('Expo SQLite deleteDatabase patch target was not found.');
  worker = worker.slice(0, deleteStart) + [
    'async function deleteDatabase(databasePath: string): Promise<void> {',
    "  if (databasePath === ':memory:') return;",
    '  if (_vfs != null && _vfsMultiTab != null) {',
    '    for (const vfs of [_vfs, _vfsMultiTab]) {',
    '      if (await persistentVfsHasFileAsync(vfs, databasePath)) {',
    '        await deleteFromPersistentVfsAsync(vfs, databasePath);',
    '        return;',
    '      }',
    '    }',
    '  }',
    '  const { vfs } = await maybeInitPersistentVfsAsync(isMultiTabVfsInUse());',
    '  await deleteFromPersistentVfsAsync(vfs, databasePath);',
    '}',
    '',
    'async function deleteFromPersistentVfsAsync(vfs: PersistentVFS, databasePath: string): Promise<void> {',
    '  if (vfs instanceof OPFSCoopSyncVFS) {',
    '    await vfs.deleteFileAsync(databasePath);',
    '    return;',
    '  }',
    '  const result = vfs.jDelete(databasePath, 0 /* unused arg, the implementation ignores it */);',
    '  if (result !== SQLITE_OK) {',
    '    throw new SQLiteErrorException(`Failed to delete database - databasePath[${databasePath}] result[${result}]`);',
    '  }',
    '}',
    '',
    'async function persistentVfsHasFileAsync(vfs: PersistentVFS, databasePath: string): Promise<boolean> {',
    '  const buffer = new DataView(new ArrayBuffer(4));',
    '  await vfs.jAccess(databasePath, 0 /* unused arg, both implementations ignore it */, buffer);',
    '  return buffer.getUint8(0) === 1;',
    '}',
  ].join('\n') + worker.slice(deleteEnd);

  const assetStart = worker.indexOf('async function importAssetDatabase(');
  const assetEnd = worker.indexOf('\n\nasync function isInTransaction(', assetStart);
  if (assetStart < 0 || assetEnd < 0) throw new Error('Expo SQLite asset import patch target was not found.');
  let assetFunction = worker.slice(assetStart, assetEnd);
  assetFunction = replaceExactlyOnce(assetFunction,
    '  const { sqlite3, vfs } = await maybeInitAsync();\n',
    '  const { sqlite3 } = await maybeInitAsync();\n  const { vfs, vfsName } = await maybeInitPersistentVfsAsync(isMultiTabVfsInUse());\n',
    'asset import VFS selection');
  assetFunction = replaceExactlyOnce(assetFunction,
    '    VFS_NAME_PERSISTENT\n  );',
    '    vfsName\n  );',
    'asset import source VFS');
  assetFunction = replaceExactlyOnce(assetFunction,
    '  const destDb = await sqlite3.open_v2(databasePath);',
    '  const destDb = await sqlite3.open_v2(databasePath, SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE, vfsName);',
    'asset import destination VFS');
  worker = worker.slice(0, assetStart) + assetFunction + worker.slice(assetEnd);

  worker = replaceExactlyOnce(worker,
    "    const vfsName = databasePath === ':memory:' ? VFS_NAME_MEMORY : VFS_NAME_PERSISTENT;\n    pointer = await sqlite3.open_v2(databasePath, flags, vfsName);",
    "    let vfsName: string;\n    if (databasePath === ':memory:') {\n      vfsName = VFS_NAME_MEMORY;\n    } else {\n      ({ vfsName } = await maybeInitPersistentVfsAsync(options.enableMultiTabSupport));\n    }\n    pointer = await sqlite3.open_v2(databasePath, flags, vfsName);",
    'database open VFS selection');

  const initStart = worker.indexOf('async function maybeInitAsync():');
  const initEnd = worker.indexOf('\n\n//#endregion Internal helpers', initStart);
  if (initStart < 0 || initEnd < 0) throw new Error('Expo SQLite VFS initializer patch target was not found.');
  worker = worker.slice(0, initStart) + [
    'async function maybeInitAsync(): Promise<{ sqlite3: SQLiteAPI; vfsMemory: MemoryVFS }> {',
    '  if (!_sqlite3) {',
    '    const module = await getWasmModuleAsync();',
    '    _sqlite3 = SQLite.Factory(module) as SQLiteAPI;',
    "    if (!_sqlite3) throw new Error('Failed to initialize wa-sqlite');",
    '    if (_vfsMemory == null) {',
    '      _vfsMemory = await MemoryVFS.create(VFS_NAME_MEMORY, module);',
    "      if (_vfsMemory == null) throw new Error('Failed to initialize MemoryVFS');",
    '    }',
    '    _sqlite3.vfs_register(_vfsMemory, true);',
    '  }',
    "  if (_vfsMemory == null) throw new Error('Invalid VFS state');",
    '  return { sqlite3: _sqlite3, vfsMemory: _vfsMemory };',
    '}',
    '',
    'function isMultiTabVfsInUse(): boolean {',
    '  return _vfsMultiTab != null && _vfs == null;',
    '}',
    '',
    'async function maybeInitPersistentVfsAsync(multiTab: boolean | undefined): Promise<{ vfs: PersistentVFS; vfsName: string }> {',
    '  const { sqlite3 } = await maybeInitAsync();',
    '  const module = await getWasmModuleAsync();',
    '  if (multiTab) {',
    '    if (_vfsMultiTab == null) {',
    '      _vfsMultiTab = await OPFSCoopSyncVFS.create(VFS_NAME_PERSISTENT_MULTI_TAB, module);',
    "      if (_vfsMultiTab == null) throw new Error('Failed to initialize OPFSCoopSyncVFS');",
    '      sqlite3.vfs_register(_vfsMultiTab, true);',
    '    }',
    '    return { vfs: _vfsMultiTab, vfsName: VFS_NAME_PERSISTENT_MULTI_TAB };',
    '  }',
    '  if (_vfs == null) {',
    '    _vfs = await AccessHandlePoolVFS.create(VFS_NAME_PERSISTENT, module);',
    "    if (_vfs == null) throw new Error('Failed to initialize AccessHandlePoolVFS');",
    '    sqlite3.vfs_register(_vfs, true);',
    '  }',
    '  return { vfs: _vfs, vfsName: VFS_NAME_PERSISTENT };',
    '}',
    '',
    'async function getWasmModuleAsync() {',
    '  _wasmModulePromise ??= WaSQLiteFactory({ locateFile: () => wasmModule });',
    '  return await _wasmModulePromise;',
    '}',
  ].join('\n') + worker.slice(initEnd);

  await Promise.all([
    fs.writeFile(workerPath, worker, 'utf8'),
    fs.writeFile(optionsPath, options, 'utf8'),
    fs.copyFile(coopVfsSourcePath, coopVfsTargetPath),
  ]);
}

export async function prepareExpoSqliteWebVfs() {
  let packageInfo;
  try {
    packageInfo = JSON.parse(await fs.readFile(packagePath, 'utf8'));
  } catch (error) {
    throw new Error(`Cannot read the installed Expo SQLite package at ${packagePath}.`, { cause: error });
  }
  if (packageInfo.version !== EXPECTED_EXPO_SQLITE_VERSION) {
    throw new Error(
      `Expo SQLite Web VFS patch expects ${EXPECTED_EXPO_SQLITE_VERSION}, found ${packageInfo.version}. Review the OPFS pool patch before updating expo-sqlite.`,
    );
  }

  let source = (await fs.readFile(vfsPath, 'utf8')).replace(/\r\n/g, '\n');
  const originalCapacity = 'const DEFAULT_CAPACITY = 6;';
  const patchedCapacity = `const DEFAULT_CAPACITY = ${DEFAULT_CAPACITY};`;
  const originalInitialization = [
    '      if (this.getCapacity() === 0) {',
    '        await this.addCapacity(DEFAULT_CAPACITY);',
    '      }',
  ].join('\n');
  const patchedInitialization = [
    '      const capacity = this.getCapacity();',
    '      if (capacity < DEFAULT_CAPACITY) {',
    '        await this.addCapacity(DEFAULT_CAPACITY - capacity);',
    '      }',
  ].join('\n');

  const originalAcquireBlock = [
    '    // Open access handles in parallel, separating associated and unassociated.',
    '    await Promise.all(',
    '      files.map(async ([name, handle]) => {',
    '        const accessHandle = await handle.createSyncAccessHandle();',
    '        this.#mapAccessHandleToName.set(accessHandle, name);',
    '        const path = this.#getAssociatedPath(accessHandle);',
    '        if (path) {',
    '          this.#mapPathToAccessHandle.set(path, accessHandle);',
    '        } else {',
    '          this.#availableAccessHandles.add(accessHandle);',
    '        }',
    '      })',
    '    );',
  ].join('\n');
  const patchedAcquireBlock = [
    '    // Close handles acquired before a competing tab rejects this VFS instance.',
    '    try {',
    '      await Promise.all(',
    '        files.map(async ([name, handle]) => {',
    '          const accessHandle = await handle.createSyncAccessHandle();',
    '          this.#mapAccessHandleToName.set(accessHandle, name);',
    '          const path = this.#getAssociatedPath(accessHandle);',
    '          if (path) {',
    '            this.#mapPathToAccessHandle.set(path, accessHandle);',
    '          } else {',
    '            this.#availableAccessHandles.add(accessHandle);',
    '          }',
    '        })',
    '      );',
    '    } catch (error) {',
    '      this.#releaseAccessHandles();',
    '      throw error;',
    '    }',
  ].join('\n');

  const hasPatchedCapacity = source.includes(patchedCapacity);
  const hasPatchedInitialization = source.includes(patchedInitialization);
  const hasPatchedAcquire = source.includes(patchedAcquireBlock);
  if ((!hasPatchedCapacity && !source.includes(originalCapacity))
    || (!hasPatchedInitialization && !source.includes(originalInitialization))
    || (!hasPatchedAcquire && !source.includes(originalAcquireBlock))) {
    throw new Error(
      'Expo SQLite Web VFS source no longer matches the reviewed 16-handle and concurrent-open cleanup patches. Refusing to edit an unknown implementation.',
    );
  }

  if (!hasPatchedCapacity) source = source.replace(originalCapacity, patchedCapacity);
  if (!hasPatchedInitialization) source = source.replace(originalInitialization, patchedInitialization);
  if (!hasPatchedAcquire) source = source.replace(originalAcquireBlock, patchedAcquireBlock);
  await fs.writeFile(vfsPath, source, 'utf8');
  await prepareMultiTabVfs();
  await prepareIndexedDB(workerPath, replaceExactlyOnce);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await prepareExpoSqliteWebVfs();
}
