import { bundledLocalizedAudioIds } from './reader-locales';
import type { GameVoiceLanguage } from './voice-preferences';
import { webContentUrl } from './web-content-url.web';
import { publicClientConfig } from './public-client-config';

const CONTENT_REVISION = publicClientConfig.contentRevision;
const questAudioCache = new Map<GameVoiceLanguage, Promise<ReadonlySet<number>>>();

export function initializeQuestAudioAvailability() {
  // Load the large shared index lazily when a task reader needs it.
  return Promise.resolve(new Set<number>() as ReadonlySet<number>);
}

export function installQuestAudioAvailability(compressed: Uint8Array) { void compressed; return 0; }
export function hasInstalledQuestAudioAvailability() { return false; }

async function readQuestAudioIds(language: GameVoiceLanguage) {
  if (!CONTENT_REVISION) throw new Error('静态内容版本未配置，请重新生成匹配的 Web 内容。');
  const url = webContentUrl(CONTENT_REVISION, `audio-dialog-ids.${language}.json`);
  let response: Response;
  try {
    response = await fetch(url, { cache: 'force-cache', credentials: 'same-origin' });
  } catch (error) {
    throw new Error(`无法连接任务语音索引（${language}），请检查内容源后重试。`, { cause: error });
  }
  if (!response.ok) throw new Error(`任务语音索引读取失败（HTTP ${response.status}），请重新部署完整内容包。`);

  let values: unknown;
  try {
    values = await response.json();
  } catch (error) {
    throw new Error(`${language} 任务语音索引格式无效，请重新部署完整内容包。`, { cause: error });
  }
  if (!Array.isArray(values) || values.length === 0
    || values.some((value) => !Number.isSafeInteger(value) || value <= 0)
    || new Set(values).size !== values.length) {
    throw new Error(`${language} 任务语音索引内容无效，请重新部署完整内容包。`);
  }
  return new Set(values as number[]) as ReadonlySet<number>;
}

function getQuestAudioIds(language: GameVoiceLanguage) {
  let pending = questAudioCache.get(language);
  if (!pending) {
    pending = readQuestAudioIds(language);
    questAudioCache.set(language, pending);
    void pending.catch(() => { if (questAudioCache.get(language) === pending) questAudioCache.delete(language); });
  }
  return pending;
}

export async function getAvailableQuestAudioIds(questId: number, dialogIds: readonly number[], language: GameVoiceLanguage = 'en-US') {
  void questId;
  if (language === 'zh-CN' || language === 'ko-KR' || (publicClientConfig.localMode && publicClientConfig.gameVoiceOrigin)) {
    const available = await bundledLocalizedAudioIds(language);
    return new Set(dialogIds.filter((dialogId) => available.has(dialogId)));
  }
  if (publicClientConfig.localMode) {
    return new Set(dialogIds.filter((dialogId) => Number.isSafeInteger(dialogId) && dialogId > 0));
  }
  const available = await getQuestAudioIds(language);
  return new Set(dialogIds.filter((dialogId) => available.has(dialogId)));
}
