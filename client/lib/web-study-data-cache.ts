type CacheKey = 'lexical' | 'word-knowledge' | 'character-voices' | 'battle-voices';

type CacheEntry = {
  key: CacheKey;
  schemaVersion: 1;
  revision: string;
  value: unknown;
};

const DATABASE_NAME = 'custom-anki-web-study-cache';
const DATABASE_VERSION = 1;
const STORE_NAME = 'parsed-content';
const warnedKeys = new Set<string>();
let databasePromise: Promise<IDBDatabase | null> | null = null;

function warnOnce(key: string, message: string, error?: unknown) {
  if (warnedKeys.has(key)) return;
  warnedKeys.add(key);
  console.warn(`[web-study-cache] ${message}`, error);
}

function openDatabase(): Promise<IDBDatabase | null> {
  if (databasePromise) return databasePromise;
  if (typeof indexedDB === 'undefined') {
    warnOnce('unavailable', 'IndexedDB is unavailable; study data will be loaded from the static content source.');
    databasePromise = Promise.resolve(null);
    return databasePromise;
  }

  databasePromise = new Promise((resolve) => {
    let request: IDBOpenDBRequest;
    try {
      request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    } catch (error) {
      warnOnce('open', 'Could not open the local parsed-content cache; using the static content source.', error);
      resolve(null);
      return;
    }
    let settled = false;
    const finish = (database: IDBDatabase | null) => {
      if (settled) {
        database?.close();
        return;
      }
      settled = true;
      resolve(database);
    };

    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(STORE_NAME)) {
        database.createObjectStore(STORE_NAME, { keyPath: 'key' });
      }
    };
    request.onsuccess = () => {
      const database = request.result;
      database.onversionchange = () => {
        database.close();
        databasePromise = null;
      };
      finish(database);
    };
    request.onerror = () => {
      warnOnce('open', 'Could not open the local parsed-content cache; using the static content source.', request.error);
      finish(null);
    };
    request.onblocked = () => {
      warnOnce('blocked', 'The local parsed-content cache is blocked; using the static content source.');
      finish(null);
    };
  });
  return databasePromise;
}

export async function readWebStudyDataCache(key: CacheKey, revision: string): Promise<unknown | null> {
  if (!revision) return null;
  const database = await openDatabase();
  if (!database) return null;

  try {
    return await new Promise<unknown | null>((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, 'readonly');
      const request = transaction.objectStore(STORE_NAME).get(key) as IDBRequest<CacheEntry | undefined>;
      request.onsuccess = () => {
        const entry = request.result;
        if (!entry) {
          resolve(null);
          return;
        }
        if (entry.schemaVersion !== 1 || entry.revision !== revision) {
          resolve(null);
          return;
        }
        resolve(entry.value);
      };
      request.onerror = () => reject(request.error ?? new Error('IndexedDB cache read failed.'));
      transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB cache read was aborted.'));
    });
  } catch (error) {
    warnOnce(`read:${key}`, `Could not read cached ${key}; loading the current revision from the static content source.`, error);
    return null;
  }
}

export async function writeWebStudyDataCache(key: CacheKey, revision: string, value: unknown): Promise<void> {
  if (!revision) return;
  const database = await openDatabase();
  if (!database) return;

  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, 'readwrite');
      transaction.objectStore(STORE_NAME).put({ key, schemaVersion: 1, revision, value } satisfies CacheEntry);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error('IndexedDB cache write failed.'));
      transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB cache write was aborted.'));
    });
  } catch (error) {
    // This is a disposable performance cache. The validated static source remains authoritative.
    warnOnce(`write:${key}`, `Could not save cached ${key}; future page loads will parse the static content again.`, error);
  }
}

export async function deleteWebStudyDataCache(key: CacheKey): Promise<void> {
  const database = await openDatabase();
  if (!database) return;
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, 'readwrite');
      transaction.objectStore(STORE_NAME).delete(key);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error('IndexedDB cache delete failed.'));
      transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB cache delete was aborted.'));
    });
  } catch (error) {
    warnOnce(`delete:${key}`, `Could not remove invalid cached ${key}; it will be revalidated on the next load.`, error);
  }
}
