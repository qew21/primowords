import { DEEPSEEK_BASE_URL, DEEPSEEK_MODEL } from './model-services';

const DATABASE_NAME = 'primowords-browser-ai';
const DATABASE_VERSION = 1;
const STORE_NAME = 'credentials';
// Retain the v1 record key so an upgrade never strands a saved credential.
const CREDENTIAL_ID = 'deepseek';
export const DEFAULT_AI_BASE_URL = DEEPSEEK_BASE_URL;
export const DEFAULT_AI_MODEL = DEEPSEEK_MODEL;
export const BROWSER_AI_CHANGE_EVENT = 'primowords-ai-settings-changed';

type BrowserAiConfig = { baseUrl: string; model: string; enabled: boolean; key: string };
export type BrowserAiPreview = Omit<BrowserAiConfig, 'key'> & { maskedKey: string; revision: string };

export class BrowserAiConfigError extends Error {}

export function normalizeAiBaseUrl(input: string) {
  const address = input.trim();
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    throw new BrowserAiConfigError('请填写完整的服务地址，例如 https://api.deepseek.com/v1。');
  }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) {
    throw new BrowserAiConfigError('请使用 HTTPS 地址。本机服务可使用 http://localhost 或 http://127.0.0.1。');
  }
  if (!/^https?:\/\//iu.test(address) || /[\s\\?#]/u.test(address) || url.username || url.password) {
    throw new BrowserAiConfigError('请检查服务地址，去掉空格、登录信息、查询参数和片段。');
  }
  const path = url.pathname.replace(/\/+$/u, '').replace(/\/chat\/completions$/u, '');
  return url.origin + path;
}

export function validateAiConfig(input: BrowserAiConfig): BrowserAiConfig {
  const baseUrl = normalizeAiBaseUrl(input.baseUrl);
  const model = input.model.trim();
  const key = input.key.trim();
  if (!model || /\s/u.test(model)) throw new BrowserAiConfigError('请填写服务商提供的模型名称。');
  if (!/^[!-~]+$/u.test(key)) throw new BrowserAiConfigError('请输入有效的 API Key，去掉空格和换行。');
  if (typeof input.enabled !== 'boolean') throw new BrowserAiConfigError('AI 开关状态无效，请重新保存配置。');
  return { baseUrl, model, key, enabled: input.enabled };
}

type StoredCredential = {
  id: typeof CREDENTIAL_ID;
  version: 1 | 2;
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

function preview({ key, ...config }: BrowserAiConfig, revision: string): BrowserAiPreview {
  return { ...config, revision, maskedKey: key.length > 8 ? '••••••••' + key.slice(-4) : '••••••••' };
}

async function decryptConfig(record: StoredCredential): Promise<BrowserAiConfig> {
  if (record.id !== CREDENTIAL_ID || (record.version !== 1 && record.version !== 2)
    || record.encryptionKey?.algorithm?.name !== 'AES-GCM'
    || !Array.isArray(record.iv) || record.iv.length !== 12
    || !Array.isArray(record.ciphertext) || !record.ciphertext.length) {
    throw new BrowserAiConfigError('本机 AI 配置已损坏，请清除后重新保存。');
  }
  try {
    const decrypted = await webCrypto().subtle.decrypt(
      { name: 'AES-GCM', iv: new Uint8Array(record.iv) },
      record.encryptionKey,
      new Uint8Array(record.ciphertext),
    );
    const value = new TextDecoder().decode(decrypted);
    // v1 stored only a DeepSeek key. Require opt-in before using it again.
    return validateAiConfig(record.version === 1
      ? { baseUrl: DEFAULT_AI_BASE_URL, model: DEFAULT_AI_MODEL, enabled: false, key: value }
      : JSON.parse(value));
  } catch {
    throw new BrowserAiConfigError('无法解密本机 AI 配置，请清除后重新保存。');
  }
}

export async function readBrowserAiConfig() {
  const record = await readRecord();
  return record ? decryptConfig(record) : null;
}

export async function readBrowserAiPreview() {
  const record = await readRecord();
  return record ? preview(await decryptConfig(record), record.iv.join()) : null;
}

export async function readBrowserAiEnabled() {
  return (await readBrowserAiConfig())?.enabled === true;
}

function notifyChange() {
  window.dispatchEvent(new Event(BROWSER_AI_CHANGE_EVENT));
}

export async function saveBrowserAiConfig(input: BrowserAiConfig, expectedRevision: string | undefined): Promise<BrowserAiPreview> {
  const baseUrl = normalizeAiBaseUrl(input.baseUrl);
  const previous = await readRecord();
  if (previous?.iv.join() !== expectedRevision) {
    throw new BrowserAiConfigError('其他页面已更改配置，请重新打开 AI 设置。');
  }
  let key = input.key.trim();
  if (!key && previous) {
    const saved = await decryptConfig(previous);
    if (baseUrl !== saved.baseUrl) throw new BrowserAiConfigError('服务地址已更改，请重新输入该服务的 API Key。');
    key = saved.key;
  }
  const config = validateAiConfig({ ...input, baseUrl, key });
  const browserCrypto = webCrypto();
  const encryptionKey = await browserCrypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const iv = browserCrypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await browserCrypto.subtle.encrypt(
    { name: 'AES-GCM', iv }, encryptionKey, new TextEncoder().encode(JSON.stringify(config)),
  );
  const database = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, 'readwrite');
    const store = transaction.objectStore(STORE_NAME);
    const request = store.get(CREDENTIAL_ID);
    let changed = false;
    request.onsuccess = () => {
      // An update or deletion in another tab during encryption takes precedence.
      if (previous?.iv.join() !== request.result?.iv.join()) {
        changed = true;
        transaction.abort();
        return;
      }
      store.put({
        id: CREDENTIAL_ID, version: 2, encryptionKey, iv: Array.from(iv),
        ciphertext: Array.from(new Uint8Array(ciphertext)),
      } satisfies StoredCredential);
    };
    transaction.oncomplete = () => { database.close(); resolve(); };
    transaction.onabort = () => {
      database.close();
      reject(new BrowserAiConfigError(changed ? '其他页面已更改配置，请刷新后再试。' : '无法保存本机 AI 配置，请检查浏览器存储权限。'));
    };
  });
  notifyChange();
  return preview(config, iv.join());
}

export async function clearBrowserAiConfig(expectedRevision: string | undefined): Promise<void> {
  const database = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, 'readwrite');
    const store = transaction.objectStore(STORE_NAME);
    const request = store.get(CREDENTIAL_ID);
    request.onsuccess = () => {
      // A damaged record has no readable preview. Otherwise only clear the record shown.
      if (expectedRevision !== undefined && request.result?.iv.join() !== expectedRevision) {
        reject(new BrowserAiConfigError('其他页面已更改配置，请重新打开 AI 设置。'));
        transaction.abort();
        return;
      }
      store.delete(CREDENTIAL_ID);
    };
    transaction.oncomplete = () => { database.close(); resolve(); };
    transaction.onabort = () => { database.close(); reject(new BrowserAiConfigError('无法清除本机 AI 配置，请重试。')); };
  });
  notifyChange();
}
