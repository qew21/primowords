import { copyFile, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

export async function prepareIndexedDB(workerPath, replaceOnce) {
  const destination = path.join(path.dirname(workerPath), 'wa-sqlite', 'IndexedDBVFS.js');
  await copyFile(new URL('./vendor/expo-sqlite-web/IndexedDBVFS.js', import.meta.url), destination);
  let worker = (await readFile(workerPath, 'utf8')).replace(/\r\n/g, '\n');
  const start = '// BEGIN custom-anki indexeddb';
  const end = '// END custom-anki indexeddb';
  const dispatch = '    const operation = sqliteOperationQueue.then(() => handleMessageImpl(message));';
  const wrapped = '    const operation = sqliteOperationQueue.then(() => indexedVfs ? indexedVfs.run(() => handleMessageImpl(message)) : handleMessageImpl(message));';
  const memory = "    if (databasePath === ':memory:') {";
  const route = `    ${start}
    if (indexed) {
      if (!indexedVfs) {
        const vfs = new IndexedDBVFS('anki-indexeddb', await getWasmModuleAsync());
        await vfs.isReady();
        sqlite3.vfs_register(vfs, false);
        indexedVfs = vfs;
      }
      await indexedVfs.load(databasePath, existing);
      vfsName = indexedVfs.name;
    } else if (databasePath !== ':memory:' && (
      typeof navigator.storage?.getDirectory !== 'function' ||
      typeof globalThis.FileSystemFileHandle?.prototype.createSyncAccessHandle !== 'function' ||
      !navigator.locks?.request
    )) {
      throw new Error('ANKI_OPFS_UNSUPPORTED');
    } else
    ${end}
${memory}`;
  const imports = "import { IndexedDBVFS } from './wa-sqlite/IndexedDBVFS';\nlet indexedVfs: IndexedDBVFS | null = null;";
  if (worker.includes(start)) {
    if (!worker.includes(imports) || !worker.includes(wrapped) || !worker.includes(route)) {
      throw new Error('Unexpected IndexedDB patch. Reinstall Web dependencies before export.');
    }
    return;
  }
  const anchor = 'type DatabasePointer = number;';
  worker = replaceOnce(worker, anchor, imports + '\n' + anchor, 'IndexedDB import');
  worker = replaceOnce(worker, dispatch, wrapped, 'IndexedDB commit barrier');
  worker = replaceOnce(worker, memory, route, 'IndexedDB route');
  worker = replaceOnce(worker, '  if (serializedData) {', `  const existing = databasePath.startsWith('idb-use/');
  const indexed = existing || databasePath.startsWith('idb-new/');
  if (indexed) databasePath = './idb-' + databasePath.slice(8);
  if (serializedData) {`, 'IndexedDB cache identity');
  await writeFile(workerPath, worker);
}
