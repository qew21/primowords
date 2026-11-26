import { getAsyncStorageItemWithRetries, setAsyncStorageItemWithRetries } from './storage-write';

const STORAGE_KEY_PREFIX = 'localListPosition:v1:';

export type LocalListPosition = {
  page: number;
  index: number;
  itemKey: string;
  /** Offset within the anchor card in React Native layout units. */
  inset?: number;
};

function storageKey(listId: string) {
  if (!listId || listId.length > 160) throw new Error('列表位置标识无效');
  return `${STORAGE_KEY_PREFIX}${encodeURIComponent(listId)}`;
}

export async function readLocalListPosition(listId: string): Promise<LocalListPosition | null> {
  const raw = await getAsyncStorageItemWithRetries(storageKey(listId), '读取本机列表位置');
  if (raw === null) return null;

  let value: unknown;
  try { value = JSON.parse(raw); }
  catch { throw new Error('本机列表位置记录无法解析，请继续浏览后重新保存。'); }
  if (!value || typeof value !== 'object') throw new Error('本机列表位置记录格式无效，请继续浏览后重新保存。');

  const position = value as Partial<LocalListPosition>;
  if (!Number.isSafeInteger(position.page) || position.page! < 1 || position.page! > 1_000_000
    || !Number.isSafeInteger(position.index) || position.index! < 0 || position.index! > 1_000_000
    || typeof position.itemKey !== 'string' || position.itemKey.length === 0 || position.itemKey.length > 512
    || (position.inset !== undefined && (typeof position.inset !== 'number' || !Number.isFinite(position.inset) || position.inset < 0 || position.inset > 100_000_000))) {
    throw new Error('本机列表位置记录超出有效范围，请继续浏览后重新保存。');
  }
  return {
    page: position.page!,
    index: position.index!,
    itemKey: position.itemKey,
    ...(position.inset === undefined ? {} : { inset: position.inset }),
  };
}

export function writeLocalListPosition(listId: string, position: LocalListPosition): Promise<void> {
  return setAsyncStorageItemWithRetries(storageKey(listId), JSON.stringify(position), '保存本机列表位置');
}
