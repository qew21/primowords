import { MemoryVFS } from './MemoryVFS.js';
import { SQLITE_OPEN_MAIN_DB, SQLITE_FCNTL_COMMIT_PHASETWO } from './sqlite-constants.js';

// SQLite runs synchronously in Expo's dedicated worker. Only committed main-file
// blocks cross the asynchronous IDB boundary. Rollback journals stay in RAM.
const BLOCK = 4096;
const storeName = 'blocks';
const conflict = '其他窗口已更新学习记录，请关闭其他窗口并刷新本页。';
const invalid = '本机 IndexedDB 学习数据库不完整，请保留站点数据并联系支持。';

function openStore(name, existing) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('custom-anki:sqlite:' + name, 1);
    request.onupgradeneeded = () => {
      if (existing) {
        request.transaction.abort();
        reject(new Error(invalid));
        return;
      }
      request.result.createObjectStore(storeName).put({ size: 0, revision: 0 }, -1);
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
}

function transaction(db, mode, run) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error || new Error(invalid));
    const store = tx.objectStore(storeName);
    const meta = store.get(-1);
    meta.onsuccess = () => {
      try {
        const value = meta.result;
        if (!Number.isSafeInteger(value?.revision) || value.revision < 0 ||
            !Number.isSafeInteger(value.size) || value.size < 0 ||
            (value.size === 0 && value.revision !== 0)) throw new Error(invalid);
        run(store, value);
      } catch (error) {
        tx.abort();
        reject(error);
      }
    };
  });
}

export class IndexedDBVFS extends MemoryVFS {
  failure = null;

  async load(path, existing) {
    const pathname = new URL(path, 'file://').pathname;
    if (this.mapNameToFile.has(pathname)) return;
    const db = await openStore(pathname, existing);
    const file = { pathname, flags: SQLITE_OPEN_MAIN_DB, db, dirty: new Set() };
    try {
      await transaction(db, 'readonly', (store, { size, revision }) => {
        file.size = size;
        file.data = new ArrayBuffer(size);
        file.revision = revision;
        const blocks = store.getAll(IDBKeyRange.lowerBound(0));
        const keys = store.getAllKeys(IDBKeyRange.lowerBound(0));
        keys.onsuccess = () => {
          if (keys.result.length !== Math.ceil(size / BLOCK) || keys.result.some((key, i) =>
            key !== i || !(blocks.result[i] instanceof ArrayBuffer) ||
            blocks.result[i].byteLength !== Math.min(BLOCK, size - i * BLOCK))) {
            store.transaction.abort();
            return;
          }
          blocks.result.forEach((block, i) => new Uint8Array(file.data, i * BLOCK, block.byteLength).set(new Uint8Array(block)));
        };
      });
      this.mapNameToFile.set(pathname, file);
    } catch (error) {
      db.close();
      throw error;
    }
  }

  jWrite(id, bytes, offset) {
    const file = this.mapIdToFile.get(id);
    const start = Math.min(file.size, offset);
    const result = super.jWrite(id, bytes, offset);
    if (file.db) {
      for (let i = Math.floor(start / BLOCK); i * BLOCK < offset + bytes.length; i++) file.dirty.add(i);
    }
    return result;
  }

  jTruncate(id, size) {
    const file = this.mapIdToFile.get(id);
    if (file.db && size < file.size) {
      new Uint8Array(file.data, size, file.size - size).fill(0);
      file.dirty.add(Math.floor(size / BLOCK));
    }
    return super.jTruncate(id, size);
  }

  jFileControl(id, op, arg) {
    const file = this.mapIdToFile.get(id);
    if (file.db && op === SQLITE_FCNTL_COMMIT_PHASETWO && file.dirty.size) {
      // A single exec can commit and then begin another transaction.
      const changes = file.pending ??= new Map();
      file.committedSize = file.size;
      for (const index of file.dirty) {
        const offset = index * BLOCK;
        if (offset < file.size) changes.set(index, file.data.slice(offset, Math.min(offset + BLOCK, file.size)));
      }
      file.dirty.clear();
    }
    return super.jFileControl(id, op, arg);
  }

  async run(operation) {
    if (this.failure) throw this.failure;
    try {
      return await operation();
    } finally {
      // Even a failing multi-statement exec may have committed earlier SQL.
      for (const file of this.mapNameToFile.values()) {
        if (!file.pending) continue;
        try {
          const size = file.committedSize;
          await transaction(file.db, 'readwrite', (store, meta) => {
            // Serialized IDB read-modify-write also protects engines without Web Locks.
            if (meta.revision !== file.revision) throw new Error(conflict);
            for (const [index, block] of file.pending) {
              if (index * BLOCK < size) store.put(block, index);
            }
            if (size < meta.size) store.delete(IDBKeyRange.lowerBound(Math.ceil(size / BLOCK)));
            store.put({ size, revision: file.revision + 1 }, -1);
          });
          file.revision++;
          file.pending = null;
        } catch (error) {
          // The RAM copy has advanced. Never acknowledge or use it after a failed commit.
          this.failure = new Error('学习记录未能保存，请检查可用空间并刷新重试。' + error);
          throw this.failure;
        }
      }
    }
  }
}
