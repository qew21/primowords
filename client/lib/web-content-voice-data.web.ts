import type { CharacterVoice } from '../types/genshin';
import { webContentUrl } from './web-content-url.web';
import { publicClientConfig } from './public-client-config';
import { deleteWebStudyDataCache, readWebStudyDataCache, writeWebStudyDataCache } from './web-study-data-cache';

const CONTENT_REVISION = publicClientConfig.contentRevision;
type VoiceCatalog = { schemaVersion: number; generatedAt: string; entries: CharacterVoice[] };
let characterVoicesPromise: Promise<readonly CharacterVoice[]> | null = null;
let battleVoicesPromise: Promise<readonly CharacterVoice[]> | null = null;
let characterVoicesData: readonly CharacterVoice[] | null = null;
let battleVoicesData: readonly CharacterVoice[] | null = null;

function validateCatalogEntries(value: unknown, label: string): readonly CharacterVoice[] {
  if (!Array.isArray(value)
    || value.some((character) => !character || typeof character.id !== 'string'
      || !Array.isArray(character.lines)
      || character.lines.some((line: unknown) => !line || typeof line !== 'object'
        || typeof (line as { id?: unknown }).id !== 'string'
        || typeof (line as { en?: unknown }).en !== 'string' || typeof (line as { zh?: unknown }).zh !== 'string'))) {
    throw new Error(`${label}目录结构不完整，请重新部署匹配的数据。`);
  }
  return value as readonly CharacterVoice[];
}

async function readCatalog(path: string, label: string, cacheKey: 'character-voices' | 'battle-voices'): Promise<readonly CharacterVoice[]> {
  if (!CONTENT_REVISION) throw new Error('Web 内容版本未配置，请重新打包 Web 内容。');
  const cached = await readWebStudyDataCache(cacheKey, CONTENT_REVISION);
  if (cached !== null) {
    try {
      return validateCatalogEntries(cached, label);
    } catch (error) {
      console.warn(`[web-content] Ignoring invalid cached ${cacheKey} for revision ${CONTENT_REVISION}; reloading the exact revision.`, error);
      await deleteWebStudyDataCache(cacheKey);
    }
  }

  let response: Response;
  try {
    response = await fetch(webContentUrl(CONTENT_REVISION, `voices/${path}`), {
      cache: 'force-cache',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    });
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') throw error;
    throw new Error(`无法读取${label}目录，请检查网络和内容源后重试。`);
  }
  if (!response.ok) throw new Error(`${label}目录读取失败（HTTP ${response.status}）。`);
  let catalog: VoiceCatalog;
  try {
    catalog = await response.json() as VoiceCatalog;
  } catch {
    throw new Error(`${label}目录格式无效，请重新部署匹配的数据。`);
  }
  if (catalog?.schemaVersion !== 1 || !catalog.generatedAt) {
    throw new Error(`${label}目录结构不完整，请重新部署匹配的数据。`);
  }
  const entries = validateCatalogEntries(catalog.entries, label);
  void writeWebStudyDataCache(cacheKey, CONTENT_REVISION, entries);
  return entries;
}

function cachedLoad(
  current: Promise<readonly CharacterVoice[]> | null,
  setCurrent: (value: Promise<readonly CharacterVoice[]> | null) => void,
  setData: (value: readonly CharacterVoice[] | null) => void,
  path: string,
  label: string,
  cacheKey: 'character-voices' | 'battle-voices',
) {
  if (current) return current;
  const pending = readCatalog(path, label, cacheKey).then((entries) => {
    setData(entries);
    return entries;
  });
  setCurrent(pending);
  void pending.catch(() => { setCurrent(null); setData(null); });
  return pending;
}

export function loadLocalCharacterVoiceCatalog() {
  return cachedLoad(characterVoicesPromise, (value) => { characterVoicesPromise = value; }, (value) => { characterVoicesData = value; }, 'character-voices.json', '角色语音', 'character-voices');
}

export function loadLocalBattleVoiceCatalog() {
  return cachedLoad(battleVoicesPromise, (value) => { battleVoicesPromise = value; }, (value) => { battleVoicesData = value; }, 'battle-voices.json', '战斗语音', 'battle-voices');
}

export function getLoadedLocalCharacterVoiceCatalog() {
  return characterVoicesData;
}

export function getLoadedLocalBattleVoiceCatalog() {
  return battleVoicesData;
}
