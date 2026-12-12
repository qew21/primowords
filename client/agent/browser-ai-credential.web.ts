const DATABASE_NAME = 'primowords-browser-ai';
const DATABASE_VERSION = 1;
const STORE_NAME = 'credentials';
const CREDENTIAL_ID = 'deepseek';

type StoredCredential = {
  id: typeof CREDENTIAL_ID;
  version: 1;
  encryptionKey: CryptoKey;
  iv: number[];
  ciphertext: number[];
};

function webCrypto() {
  if (typeof crypto === 'undefined' || !crypto.subtle || typeof indexedDB === 'undefined') {
    throw new Error('当前浏览器不支持加密的本地 AI 配置，请使用最新版 Chrome、Edge、Firefox 或 Safari。');
  }
  return crypto;
}

function openDatabase(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('当前浏览器不支持 IndexedDB，无法保存本机 AI 配置。'));
  }
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) {
        request.result.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => {
      const database = request.result;
      database.onversionchange = () => database.close();
      resolve(database);
    };
    request.onerror = () => reject(new Error('无法打开浏览器本地 AI 配置，请检查本站点的存储权限。'));
    request.onblocked = () => reject(new Error('浏览器 AI 配置数据库正在升级，请关闭其他预览标签页后重试。'));
  });
}

async function readRecord(): Promise<StoredCredential | null> {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, 'readonly');
    const request = transaction.objectStore(STORE_NAME).get(CREDENTIAL_ID);
    let record: StoredCredential | null = null;
    request.onsuccess = () => { record = (request.result as StoredCredential | undefined) ?? null; };
    request.onerror = () => reject(new Error('无法读取浏览器中的 AI 配置。'));
    transaction.oncomplete = () => { database.close(); resolve(record); };
    transaction.onerror = () => { database.close(); reject(new Error('读取浏览器中的 AI 配置失败。')); };
    transaction.onabort = () => { database.close(); reject(new Error('读取浏览器中的 AI 配置已中断。')); };
  });
}

function validateRecord(value: StoredCredential | null): value is StoredCredential {
  return Boolean(value && value.id === CREDENTIAL_ID && value.version === 1
    && value.encryptionKey && value.encryptionKey.algorithm.name === 'AES-GCM'
    && Array.isArray(value.iv) && value.iv.length === 12
    && Array.isArray(value.ciphertext) && value.ciphertext.length > 0);
}

function maskApiKey(key: string) {
  if (key.length <= 10) return `${key.slice(0, 3)}${'•'.repeat(Math.max(4, key.length - 6))}${key.slice(-3)}`;
  return `${key.slice(0, 6)}${'•'.repeat(Math.min(16, key.length - 10))}${key.slice(-4)}`;
}

export async function readDeepSeekApiKey(): Promise<string | null> {
  const record = await readRecord();
  if (!record) return null;
  if (!validateRecord(record)) throw new Error('浏览器中的 DeepSeek 配置已损坏，请清除后重新保存。');
  try {
    const decrypted = await webCrypto().subtle.decrypt(
      { name: 'AES-GCM', iv: new Uint8Array(record.iv) },
      record.encryptionKey,
      new Uint8Array(record.ciphertext),
    );
    const key = new TextDecoder().decode(decrypted);
    if (!key.trim() || /\s/u.test(key)) throw new Error('无效的 API Key');
    return key;
  } catch {
    throw new Error('浏览器中的 DeepSeek Key 无法解密，可能是本地数据损坏，请清除后重新保存。');
  }
}

export async function readDeepSeekApiKeyPreview(): Promise<string | null> {
  const key = await readDeepSeekApiKey();
  return key ? maskApiKey(key) : null;
}

export async function saveDeepSeekApiKey(value: string): Promise<string> {
  const key = value.trim();
  if (!key || /\s/u.test(key)) throw new Error('请填写有效的 DeepSeek API Key。');
  const browserCrypto = webCrypto();
  let encryptionKey: CryptoKey;
  try {
    encryptionKey = await browserCrypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  } catch {
    throw new Error('浏览器无法创建本地加密密钥，请检查浏览器安全设置。');
  }
  const iv = browserCrypto.getRandomValues(new Uint8Array(12));
  let ciphertext: ArrayBuffer;
  try {
    ciphertext = await browserCrypto.subtle.encrypt({ name: 'AES-GCM', iv }, encryptionKey, new TextEncoder().encode(key));
  } catch {
    throw new Error('无法加密 DeepSeek API Key，请重试。');
  }

  const database = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, 'readwrite');
    transaction.objectStore(STORE_NAME).put({
      id: CREDENTIAL_ID,
      version: 1,
      encryptionKey,
      iv: Array.from(iv),
      ciphertext: Array.from(new Uint8Array(ciphertext)),
    } satisfies StoredCredential);
    transaction.oncomplete = () => { database.close(); resolve(); };
    transaction.onerror = () => { database.close(); reject(new Error('加密后的 Key 无法保存到浏览器，请检查本站点的存储权限。')); };
    transaction.onabort = () => { database.close(); reject(new Error('保存浏览器 AI 配置已中断，请重试。')); };
  });
  return maskApiKey(key);
}

export async function clearDeepSeekApiKey(): Promise<void> {
  const database = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, 'readwrite');
    transaction.objectStore(STORE_NAME).delete(CREDENTIAL_ID);
    transaction.oncomplete = () => { database.close(); resolve(); };
    transaction.onerror = () => { database.close(); reject(new Error('无法删除浏览器中的 DeepSeek Key，请重试。')); };
    transaction.onabort = () => { database.close(); reject(new Error('删除浏览器 AI 配置已中断，请重试。')); };
  });
}
