import type { CharacterVoice } from '../types/genshin';
import { webContentUrl } from './web-content-url.web';
import { publicClientConfig } from './public-client-config';

const CONTENT_REVISION = publicClientConfig.contentRevision;
type VoiceCatalog = { schemaVersion: number; generatedAt: string; entries: CharacterVoice[] };
let characterVoicesPromise: Promise<readonly CharacterVoice[]> | null = null;
let battleVoicesPromise: Promise<readonly CharacterVoice[]> | null = null;
let characterVoicesData: readonly CharacterVoice[] | null = null;
let battleVoicesData: readonly CharacterVoice[] | null = null;

async function readCatalog(path: string, label: string): Promise<readonly CharacterVoice[]> {
  if (!CONTENT_REVISION) throw new Error('Web 内容版本未配置，请重新打包 Web 内容。');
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
  if (catalog?.schemaVersion !== 1 || !catalog.generatedAt || !Array.isArray(catalog.entries)
    || catalog.entries.some((character) => !character || typeof character.id !== 'string'
      || !Array.isArray(character.lines)
      || character.lines.some((line) => !line || typeof line.id !== 'string'
        || typeof line.en !== 'string' || typeof line.zh !== 'string'))) {
    throw new Error(`${label}目录结构不完整，请重新部署匹配的数据。`);
  }
  return catalog.entries;
}

function cachedLoad(
  current: Promise<readonly CharacterVoice[]> | null,
  setCurrent: (value: Promise<readonly CharacterVoice[]> | null) => void,
  setData: (value: readonly CharacterVoice[] | null) => void,
  path: string,
  label: string,
) {
  if (current) return current;
  const pending = readCatalog(path, label).then((entries) => {
    setData(entries);
    return entries;
  });
  setCurrent(pending);
  void pending.catch(() => { setCurrent(null); setData(null); });
  return pending;
}

export function loadLocalCharacterVoiceCatalog() {
  return cachedLoad(characterVoicesPromise, (value) => { characterVoicesPromise = value; }, (value) => { characterVoicesData = value; }, 'character-voices.json', '角色语音');
}

export function loadLocalBattleVoiceCatalog() {
  return cachedLoad(battleVoicesPromise, (value) => { battleVoicesPromise = value; }, (value) => { battleVoicesData = value; }, 'battle-voices.json', '战斗语音');
}

export function getLoadedLocalCharacterVoiceCatalog() {
  return characterVoicesData;
}

export function getLoadedLocalBattleVoiceCatalog() {
  return battleVoicesData;
}
