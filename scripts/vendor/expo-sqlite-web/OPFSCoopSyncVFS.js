// Copyright 2024 Roy T. Hashimoto. All Rights Reserved.
// Adapted from wa-sqlite's OPFSCoopSyncVFS for expo-sqlite 16.0.10.
// The deleteFileAsync helper is the Expo integration needed by deleteDatabaseAsync.
import { FacadeVFS } from './FacadeVFS.js';
import * as VFS from './VFS.js';

const DEFAULT_TEMPORARY_FILES = 10;
const LOCK_NOTIFY_INTERVAL = 1000;
const HELD_RETRY_TIMEOUT = 5000;
const HELD_RETRY_INTERVAL = 10;
const HELD_ERRORS = new Set(['NoModificationAllowedError', 'InvalidStateError']);
const DB_RELATED_FILE_SUFFIXES = ['', '-journal', '-wal'];

const finalizationRegistry = new FinalizationRegistry((releaser) => releaser());

class File {
  path;
  flags;
  accessHandle;
  persistentFile;

  constructor(path, flags) {
    this.path = path;
    this.flags = flags;
  }
}

async function removeOpfsEntry(path) {
  const segments = path.split('/').filter((segment) => segment);
  const name = segments.pop();
  if (!name) return;

  try {
    let directoryHandle = await navigator.storage.getDirectory();
    for (const segment of segments) {
      directoryHandle = await directoryHandle.getDirectoryHandle(segment, { create: false });
    }
    await directoryHandle.removeEntry(name);
  } catch (error) {
    if (error?.name !== 'NotFoundError') throw error;
  }
}

class PersistentFile {
  fileHandle;
  accessHandle = null;
  isLockBusy = false;
  isFileLocked = false;
  isRequestInProgress = false;
  handleLockReleaser = null;
  handleRequestChannel;
  isHandleRequested = false;

  constructor(fileHandle) {
    this.fileHandle = fileHandle;
  }
}

export class OPFSCoopSyncVFS extends FacadeVFS {
  mapIdToFile = new Map();
  lastError = null;
  log = null;
  persistentFiles = new Map();
  boundAccessHandles = new Map();
  unboundAccessHandles = new Set();
  accessiblePaths = new Set();
  releaser = null;

  static async create(name, module) {
    const vfs = new OPFSCoopSyncVFS(name, module);
    await Promise.all([vfs.isReady(), vfs.#initialize(DEFAULT_TEMPORARY_FILES)]);
    return vfs;
  }

  constructor(name, module) {
    super(name, module);
  }

  async #initialize(temporaryFileCount) {
    const root = await navigator.storage.getDirectory();
    for await (const entry of root.values()) {
      if (entry.kind === 'directory' && entry.name.startsWith('.ahp-')) {
        await navigator.locks.request(entry.name, { ifAvailable: true }, async (lock) => {
          if (lock) {
            this.log?.(`Deleting temporary directory ${entry.name}`);
            await root.removeEntry(entry.name, { recursive: true }).catch((error) => {
              if (error?.name !== 'NotFoundError' && error?.name !== 'NoModificationAllowedError') throw error;
            });
          } else {
            this.log?.(`Temporary directory ${entry.name} is in use`);
          }
        });
      }
    }

    const temporaryDirectoryName = `.ahp-${Math.random().toString(36).slice(2)}`;
    this.releaser = await new Promise((resolve) => {
      navigator.locks.request(temporaryDirectoryName, () => new Promise(resolve));
    });
    finalizationRegistry.register(this, this.releaser);
    const temporaryDirectory = await root.getDirectoryHandle(temporaryDirectoryName, { create: true });

    for (let index = 0; index < temporaryFileCount; index++) {
      const file = await temporaryDirectory.getFileHandle(`${index}.tmp`, { create: true });
      this.unboundAccessHandles.add(await file.createSyncAccessHandle());
    }
  }

  jOpen(zName, fileId, flags, pOutFlags) {
    try {
      const url = new URL(zName || Math.random().toString(36).slice(2), 'file://');
      const path = url.pathname;

      if (flags & VFS.SQLITE_OPEN_MAIN_DB) {
        const persistentFile = this.persistentFiles.get(path);
        if (persistentFile?.isRequestInProgress) {
          return VFS.SQLITE_BUSY;
        } else if (!persistentFile) {
          this.log?.(`creating persistent file for ${path}`);
          const create = !!(flags & VFS.SQLITE_OPEN_CREATE);
          this._module.retryOps.push((async () => {
            try {
              let directoryHandle = await navigator.storage.getDirectory();
              const directories = path.split('/').filter((segment) => segment);
              const filename = directories.pop();
              for (const directory of directories) {
                directoryHandle = await directoryHandle.getDirectoryHandle(directory, { create });
              }

              for (const suffix of DB_RELATED_FILE_SUFFIXES) {
                const fileHandle = await directoryHandle.getFileHandle(filename + suffix, { create });
                await this.#createPersistentFile(fileHandle);
              }

              const file = new File(path, flags);
              file.persistentFile = this.persistentFiles.get(path);
              await this.#requestAccessHandle(file);
            } catch (error) {
              this.persistentFiles.set(path, new PersistentFile(null));
              this.lastError = error;
              console.error(error);
            }
          })());
          return VFS.SQLITE_BUSY;
        } else if (!persistentFile.fileHandle) {
          this.persistentFiles.delete(path);
          return VFS.SQLITE_CANTOPEN;
        } else if (!persistentFile.accessHandle) {
          this._module.retryOps.push((async () => {
            const file = new File(path, flags);
            file.persistentFile = this.persistentFiles.get(path);
            await this.#requestAccessHandle(file);
          })());
          return VFS.SQLITE_BUSY;
        }
      }

      if (!this.accessiblePaths.has(path) && !(flags & VFS.SQLITE_OPEN_CREATE)) {
        throw new Error(`File ${path} not found`);
      }

      const file = new File(path, flags);
      this.mapIdToFile.set(fileId, file);
      if (this.persistentFiles.has(path)) {
        file.persistentFile = this.persistentFiles.get(path);
      } else if (this.boundAccessHandles.has(path)) {
        file.accessHandle = this.boundAccessHandles.get(path);
      } else if (this.unboundAccessHandles.size) {
        file.accessHandle = this.unboundAccessHandles.values().next().value;
        file.accessHandle.truncate(0);
        this.unboundAccessHandles.delete(file.accessHandle);
        this.boundAccessHandles.set(path, file.accessHandle);
      }
      this.accessiblePaths.add(path);
      pOutFlags.setInt32(0, flags, true);
      return VFS.SQLITE_OK;
    } catch (error) {
      this.lastError = error;
      return VFS.SQLITE_CANTOPEN;
    }
  }

  async deleteFileAsync(zName) {
    const basePath = new URL(zName, 'file://').pathname;
    for (const suffix of DB_RELATED_FILE_SUFFIXES) {
      const path = basePath + suffix;
      const persistentFile = this.persistentFiles.get(path);
      if (persistentFile?.accessHandle) {
        persistentFile.accessHandle.truncate(0);
        this.accessiblePaths.delete(path);
        continue;
      }

      this.boundAccessHandles.get(path)?.truncate(0);
      this.accessiblePaths.delete(path);
      if (persistentFile) {
        persistentFile.handleRequestChannel?.close();
        this.persistentFiles.delete(path);
      }
      await removeOpfsEntry(path);
    }
  }

  jDelete(zName, syncDir) {
    void syncDir;
    try {
      const path = new URL(zName, 'file://').pathname;
      if (this.persistentFiles.has(path)) {
        this.persistentFiles.get(path).accessHandle.truncate(0);
      } else {
        this.boundAccessHandles.get(path)?.truncate(0);
      }
      this.accessiblePaths.delete(path);
      return VFS.SQLITE_OK;
    } catch (error) {
      this.lastError = error;
      return VFS.SQLITE_IOERR_DELETE;
    }
  }

  jAccess(zName, flags, pResOut) {
    try {
      const path = new URL(zName, 'file://').pathname;
      pResOut.setInt32(0, this.accessiblePaths.has(path) ? 1 : 0, true);
      return VFS.SQLITE_OK;
    } catch (error) {
      this.lastError = error;
      return VFS.SQLITE_IOERR_ACCESS;
    }
  }

  jClose(fileId) {
    try {
      const file = this.mapIdToFile.get(fileId);
      this.mapIdToFile.delete(fileId);
      if (file?.flags & VFS.SQLITE_OPEN_MAIN_DB) {
        if (file.persistentFile?.handleLockReleaser) this.#releaseAccessHandle(file);
      } else if (file?.flags & VFS.SQLITE_OPEN_DELETEONCLOSE) {
        file.accessHandle.truncate(0);
        this.accessiblePaths.delete(file.path);
        if (!this.persistentFiles.has(file.path)) {
          this.boundAccessHandles.delete(file.path);
          this.unboundAccessHandles.add(file.accessHandle);
        }
      }
      return VFS.SQLITE_OK;
    } catch (error) {
      this.lastError = error;
      return VFS.SQLITE_IOERR_CLOSE;
    }
  }

  jRead(fileId, pData, offset) {
    try {
      const file = this.mapIdToFile.get(fileId);
      const accessHandle = file.accessHandle || file.persistentFile.accessHandle;
      const bytesRead = accessHandle.read(pData.subarray(), { at: offset });
      if (file.flags & VFS.SQLITE_OPEN_MAIN_DB && !file.persistentFile.isFileLocked) {
        this.#releaseAccessHandle(file);
      }
      if (bytesRead < pData.byteLength) {
        pData.fill(0, bytesRead);
        return VFS.SQLITE_IOERR_SHORT_READ;
      }
      return VFS.SQLITE_OK;
    } catch (error) {
      this.lastError = error;
      return VFS.SQLITE_IOERR_READ;
    }
  }

  jWrite(fileId, pData, offset) {
    try {
      const file = this.mapIdToFile.get(fileId);
      const accessHandle = file.accessHandle || file.persistentFile.accessHandle;
      const bytesWritten = accessHandle.write(pData.subarray(), { at: offset });
      if (bytesWritten !== pData.byteLength) throw new Error('short write');
      return VFS.SQLITE_OK;
    } catch (error) {
      this.lastError = error;
      return VFS.SQLITE_IOERR_WRITE;
    }
  }

  jTruncate(fileId, size) {
    try {
      const file = this.mapIdToFile.get(fileId);
      (file.accessHandle || file.persistentFile.accessHandle).truncate(size);
      return VFS.SQLITE_OK;
    } catch (error) {
      this.lastError = error;
      return VFS.SQLITE_IOERR_TRUNCATE;
    }
  }

  jSync(fileId, flags) {
    void flags;
    try {
      const file = this.mapIdToFile.get(fileId);
      (file.accessHandle || file.persistentFile.accessHandle).flush();
      return VFS.SQLITE_OK;
    } catch (error) {
      this.lastError = error;
      return VFS.SQLITE_IOERR_FSYNC;
    }
  }

  jFileSize(fileId, pSize64) {
    try {
      const file = this.mapIdToFile.get(fileId);
      const size = (file.accessHandle || file.persistentFile.accessHandle).getSize();
      pSize64.setBigInt64(0, BigInt(size), true);
      return VFS.SQLITE_OK;
    } catch (error) {
      this.lastError = error;
      return VFS.SQLITE_IOERR_FSTAT;
    }
  }

  jLock(fileId) {
    const file = this.mapIdToFile.get(fileId);
    if (file.persistentFile.isRequestInProgress) {
      file.persistentFile.isLockBusy = true;
      return VFS.SQLITE_BUSY;
    }

    file.persistentFile.isFileLocked = true;
    if (!file.persistentFile.handleLockReleaser) {
      file.persistentFile.handleRequestChannel.onmessage = () => {
        if (file.persistentFile.isFileLocked) {
          file.persistentFile.isHandleRequested = true;
        } else {
          this.#releaseAccessHandle(file);
        }
        file.persistentFile.handleRequestChannel.onmessage = null;
      };
      this.#requestAccessHandle(file);
      file.persistentFile.isLockBusy = true;
      return VFS.SQLITE_BUSY;
    }
    file.persistentFile.isLockBusy = false;
    return VFS.SQLITE_OK;
  }

  jUnlock(fileId, lockType) {
    const file = this.mapIdToFile.get(fileId);
    if (lockType === VFS.SQLITE_LOCK_NONE && !file.persistentFile.isLockBusy) {
      file.persistentFile.isFileLocked = false;
      if (file.persistentFile.isHandleRequested) {
        setTimeout(() => {
          if (!file.persistentFile.isFileLocked && file.persistentFile.isHandleRequested) {
            this.#releaseAccessHandle(file);
            file.persistentFile.isHandleRequested = false;
          }
        });
      }
    }
    return VFS.SQLITE_OK;
  }

  jFileControl(fileId, operation, argument) {
    try {
      const file = this.mapIdToFile.get(fileId);
      if (operation === VFS.SQLITE_FCNTL_PRAGMA) {
        const key = extractString(argument, 4);
        const value = extractString(argument, 8);
        this.log?.('xFileControl', file.path, 'PRAGMA', key, value);
        if (key?.toLowerCase() === 'journal_mode' && value
          && !['off', 'memory', 'delete', 'wal'].includes(value.toLowerCase())) {
          throw new Error('journal_mode must be "off", "memory", "delete", or "wal"');
        }
      }
    } catch (error) {
      this.lastError = error;
      return VFS.SQLITE_IOERR;
    }
    return VFS.SQLITE_NOTFOUND;
  }

  jGetLastError(buffer) {
    if (this.lastError) {
      console.error(this.lastError);
      const output = buffer.subarray(0, buffer.byteLength - 1);
      const { written } = new TextEncoder().encodeInto(this.lastError.message, output);
      buffer[written] = 0;
    }
    return VFS.SQLITE_OK;
  }

  async #createPersistentFile(fileHandle) {
    const persistentFile = new PersistentFile(fileHandle);
    const root = await navigator.storage.getDirectory();
    const relativePath = await root.resolve(fileHandle);
    const path = `/${relativePath.join('/')}`;
    persistentFile.handleRequestChannel = new BroadcastChannel(`ahp:${path}`);
    this.persistentFiles.set(path, persistentFile);
    if ((await fileHandle.getFile()).size) this.accessiblePaths.add(path);
    return persistentFile;
  }

  #requestAccessHandle(file) {
    console.assert(!file.persistentFile.handleLockReleaser);
    if (!file.persistentFile.isRequestInProgress) {
      file.persistentFile.isRequestInProgress = true;
      this._module.retryOps.push((async () => {
        file.persistentFile.handleLockReleaser = await this.#acquireLock(file.persistentFile);
        try {
          const deadline = performance.now() + HELD_RETRY_TIMEOUT;
          while (true) {
            const acquired = [];
            const results = await Promise.allSettled(DB_RELATED_FILE_SUFFIXES.map(async (suffix) => {
              const persistentFile = this.persistentFiles.get(file.path + suffix);
              if (persistentFile) {
                persistentFile.accessHandle = await persistentFile.fileHandle.createSyncAccessHandle();
                acquired.push(() => {
                  persistentFile.accessHandle?.close();
                  persistentFile.accessHandle = null;
                });
              }
            }));
            const failure = results.find((result) => result.status === 'rejected');
            if (!failure) break;
            if (!HELD_ERRORS.has(failure.reason?.name) || performance.now() >= deadline) {
              throw failure.reason;
            }
            for (const close of acquired) close();
            await wait(HELD_RETRY_INTERVAL);
          }
          for (const suffix of DB_RELATED_FILE_SUFFIXES) {
            const path = file.path + suffix;
            if (this.persistentFiles.get(path)?.accessHandle?.getSize()) this.accessiblePaths.add(path);
          }
        } catch (error) {
          this.#releaseAccessHandle(file);
          throw error;
        } finally {
          file.persistentFile.isRequestInProgress = false;
        }
      })());
      return this._module.retryOps.at(-1);
    }
    return Promise.resolve();
  }

  #releaseAccessHandle(file) {
    for (const suffix of DB_RELATED_FILE_SUFFIXES) {
      const persistentFile = this.persistentFiles.get(file.path + suffix);
      persistentFile?.accessHandle?.close();
      if (persistentFile) persistentFile.accessHandle = null;
    }
    file.persistentFile.handleLockReleaser?.();
    file.persistentFile.handleLockReleaser = null;
  }

  #acquireLock(persistentFile) {
    return new Promise((resolve) => {
      const lockName = persistentFile.handleRequestChannel.name;
      const notify = () => persistentFile.handleRequestChannel.postMessage(null);
      const notifyId = setInterval(notify, LOCK_NOTIFY_INTERVAL);
      setTimeout(notify);
      navigator.locks.request(lockName, () => {
        clearInterval(notifyId);
        return new Promise(resolve);
      });
    });
  }
}

function wait(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function extractString(dataView, offset) {
  const pointer = dataView.getUint32(offset, true);
  if (pointer) {
    const chars = new Uint8Array(dataView.buffer, pointer);
    return new TextDecoder().decode(chars.subarray(0, chars.indexOf(0)));
  }
  return null;
}
