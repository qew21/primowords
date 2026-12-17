import { archiveBucket } from '../../shared/archive-bucket';
import { searchBrowserContent } from './browser-content-search.web';
import type {
  GameSettingsResponse,
  LocalGameSettingText,
  QuestCatalogResponse,
  QuestDetail,
  GameSettingReaderCategoryCode,
} from '../types/genshin';
import type {
  LocalGameSettingsOptions,
  LocalQuestCatalogOptions,
  QuestContentSyncState,
  QuestOfflineStatus,
} from './quest-content-store.types';
import type { LocalGenshinTerm } from './quest-content-store.types';
import { buildWebGameSettingsResponse } from '../../shared/web-game-settings';
import { buildWebQuestCatalogResponse } from '../../shared/web-quest-catalog';
import { webContentUrl } from './web-content-url.web';
import { publicClientConfig } from './public-client-config';

export type { QuestContentSyncState, QuestOfflineStatus } from './quest-content-store.types';
export type { LocalGenshinTerm } from './quest-content-store.types';

const CONTENT_REVISION = publicClientConfig.contentRevision;
const CONTENT_LABEL = '静态内容';
type WebQuestManifest = {
  schemaVersion: number;
  revision: string;
  latestSnapshot: string;
  questCount: number;
};
type WebQuestCatalogFile = {
  schemaVersion: number;
  generatedAt: string;
  latestSnapshot: string;
  versions: unknown[];
  quests: QuestCatalogResponse['quests'];
};
type WebQuestAudioPresenceFile = {
  schemaVersion: number;
  questIds: number[];
};
type WebVersionsFile = Pick<QuestCatalogResponse, 'generatedAt' | 'latestSnapshot' | 'versions'>;
type GenshinTermSource = Array<{
  id: string;
  en: string;
  zhCN: string;
  ja?: string | null;
  notesZh?: string | null;
  variants?: { en?: string[] };
}>;

let manifestPromise: Promise<WebQuestManifest> | null = null;
let versionsPromise: Promise<QuestCatalogResponse['versions']> | null = null;
let questCatalogPromise: Promise<WebQuestCatalogFile> | null = null;
let questAudioPresencePromise: Promise<Set<number>> | null = null;
let genshinTermsPromise: Promise<GenshinTermSource> | null = null;
type SettingsPayload = {
  schemaVersion: number;
  generatedAt: string;
  game: 'Genshin';
  categories: GameSettingsResponse['categories'];
  entries: Record<string, Array<GameSettingsResponse['entries'][number] & {
    contentByLanguage?: Record<string, { title: string; content: string }>;
  }>>;
};
type SettingsCatalogPayload = Omit<SettingsPayload, 'entries'> & {
  entries: Record<string, GameSettingsResponse['entries']>;
};
let settingsPayloadPromise: Promise<SettingsPayload> | null = null;
let settingsCatalogPromise: Promise<SettingsCatalogPayload> | null = null;

function requireContentRevision() {
  if (!CONTENT_REVISION) {
    throw new Error(`${CONTENT_LABEL} Web 内容版本未配置，请重新生成匹配的内容包。`);
  }
  return CONTENT_REVISION;
}

async function readJson<T>(path: string, label: string, cache: RequestCache = 'force-cache'): Promise<T> {
  requireContentRevision();
  let response: Response;
  try {
    response = await fetch(path, {
      cache,
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    });
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') throw error;
    throw new Error(`无法读取${CONTENT_LABEL} ${label}，请检查本地内容包后重试。`);
  }
  if (!response.ok) throw new Error(`${CONTENT_LABEL} ${label}读取失败（HTTP ${response.status}）。`);
  try {
    return await response.json() as T;
  } catch {
    throw new Error(`${CONTENT_LABEL} ${label}格式无效，请重新生成匹配的 Web 内容。`);
  }
}

function contentPath(fileName: string) {
  return webContentUrl(requireContentRevision(), fileName);
}

function readManifest() {
  if (!manifestPromise) {
    const pending = readJson<WebQuestManifest>(contentPath('manifest.json'), '任务目录').then((manifest) => {
      if (manifest?.schemaVersion !== 1 || manifest.revision !== CONTENT_REVISION
        || typeof manifest.latestSnapshot !== 'string' || !manifest.latestSnapshot
        || !Number.isSafeInteger(manifest.questCount) || manifest.questCount < 1) {
        throw new Error(`${CONTENT_LABEL}任务目录与 Web 程序版本不一致，请重新生成匹配的内容包。`);
      }
      return manifest;
    });
    manifestPromise = pending;
    void pending.catch(() => { if (manifestPromise === pending) manifestPromise = null; });
  }
  return manifestPromise;
}

async function readVersions() {
  if (!versionsPromise) {
    const pending = readJson<WebVersionsFile>(contentPath('versions.json'), '任务版本目录').then((file) => {
      if (!file || typeof file.generatedAt !== 'string' || !file.generatedAt
        || typeof file.latestSnapshot !== 'string' || !file.latestSnapshot
        || !Array.isArray(file.versions) || file.versions.length === 0
        || file.versions.some((item) => !item || typeof item.version !== 'string'
          || !Number.isSafeInteger(item.questCount) || item.questCount < 1)) {
        throw new Error(`${CONTENT_LABEL}任务版本目录无效，请重新生成匹配的内容包。`);
      }
      return file.versions;
    });
    versionsPromise = pending;
    void pending.catch(() => { if (versionsPromise === pending) versionsPromise = null; });
  }
  return versionsPromise;
}

function readQuestCatalog() {
  if (!questCatalogPromise) {
    const pending = (async () => {
      const [manifest, catalog, versions] = await Promise.all([
        readManifest(),
        readJson<WebQuestCatalogFile>(contentPath('catalog.json'), '任务目录'),
        readVersions(),
      ]);
      if (catalog?.schemaVersion !== 1 || typeof catalog.generatedAt !== 'string' || !catalog.generatedAt
        || typeof catalog.latestSnapshot !== 'string' || catalog.latestSnapshot !== manifest.latestSnapshot
        || !Array.isArray(catalog.versions) || !Array.isArray(catalog.quests)
        || catalog.quests.length !== manifest.questCount || catalog.quests.length === 0) {
        throw new Error(`${CONTENT_LABEL}任务目录与内容清单不匹配，请重新生成完整内容包。`);
      }
      const questIds = new Set<number>();
      const versionCounts = new Map<string, number>();
      for (const quest of catalog.quests) {
        if (!quest || !Number.isSafeInteger(quest.id) || quest.id <= 0 || typeof quest.version !== 'string'
          || !quest.title || typeof quest.title.en !== 'string' || typeof quest.title.zh !== 'string'
          || !quest.description || typeof quest.description.en !== 'string' || typeof quest.description.zh !== 'string'
          || questIds.has(quest.id)) {
          throw new Error(`${CONTENT_LABEL}任务目录包含无效或重复的任务记录，请重新生成完整内容包。`);
        }
        questIds.add(quest.id);
        versionCounts.set(quest.version, (versionCounts.get(quest.version) ?? 0) + 1);
      }
      const listedQuestCount = versions.reduce((total, item) => total + item.questCount, 0);
      if (listedQuestCount !== questIds.size || versions.length !== versionCounts.size
        || versions.some((item) => versionCounts.get(item.version) !== item.questCount)) {
        throw new Error(`${CONTENT_LABEL}任务目录与版本统计不匹配，请重新生成匹配的内容包。`);
      }
      return catalog;
    })();
    questCatalogPromise = pending;
    void pending.catch(() => { if (questCatalogPromise === pending) questCatalogPromise = null; });
  }
  return questCatalogPromise;
}

function readQuestAudioPresence() {
  if (!questAudioPresencePromise) {
    const pending = (async () => {
      const catalog = await readQuestCatalog();
      if (publicClientConfig.localMode) {
        const audioQuestIds = new Set<number>();
        for (const quest of catalog.quests) {
          if (typeof quest.hasAudio !== 'boolean') {
            throw new Error('任务目录缺少配音标记，请重新生成匹配的内容包。');
          }
          if (quest.hasAudio) audioQuestIds.add(quest.id);
        }
        return audioQuestIds;
      }

      const file = await readJson<WebQuestAudioPresenceFile>(contentPath('audio-presence.json'), '任务语音目录');
      if (file?.schemaVersion !== 1 || !Array.isArray(file.questIds)) {
        throw new Error(`${CONTENT_LABEL}任务语音目录无效，请重新生成匹配的内容包。`);
      }
      const catalogIds = new Set(catalog.quests.map((quest) => quest.id));
      const audioQuestIds = new Set<number>();
      for (const id of file.questIds) {
        if (!Number.isSafeInteger(id) || id <= 0 || !catalogIds.has(id) || audioQuestIds.has(id)) {
          throw new Error(`${CONTENT_LABEL}任务语音目录包含无效或重复的任务编号，请重新生成匹配的内容包。`);
        }
        audioQuestIds.add(id);
      }
      return audioQuestIds;
    })();
    questAudioPresencePromise = pending;
    void pending.catch(() => { if (questAudioPresencePromise === pending) questAudioPresencePromise = null; });
  }
  return questAudioPresencePromise;
}

function readSettingsPayload() {
  if (!settingsPayloadPromise) {
    const pending = readJson<SettingsPayload>(contentPath('settings.json'), '游戏设定目录').then((payload) => {
      if (payload?.schemaVersion !== 1 || payload.game !== 'Genshin'
        || typeof payload.generatedAt !== 'string' || !payload.generatedAt
        || !Array.isArray(payload.categories) || !payload.entries) {
        throw new Error(`${CONTENT_LABEL}游戏设定目录结构无效，请重新生成匹配的内容。`);
      }
      for (const category of payload.categories) {
        const entries = payload.entries[category.code];
        if (!Array.isArray(entries) || entries.length !== category.count
          || entries.some((entry) => entry.category !== category.code || typeof entry.id !== 'string')) {
          throw new Error(`${CONTENT_LABEL}游戏设定分类不完整：${category.code}。`);
        }
      }
      return payload;
    });
    settingsPayloadPromise = pending;
    void pending.catch(() => { if (settingsPayloadPromise === pending) settingsPayloadPromise = null; });
  }
  return settingsPayloadPromise;
}

function readSettingsCatalog() {
  if (!settingsCatalogPromise) {
    const pending = readJson<SettingsCatalogPayload>(contentPath('settings-catalog.json'), '游戏设定目录').then((payload) => {
      if (payload?.schemaVersion !== 1 || payload.game !== 'Genshin'
        || typeof payload.generatedAt !== 'string' || !payload.generatedAt
        || !Array.isArray(payload.categories) || !payload.entries) {
        throw new Error(`${CONTENT_LABEL}游戏设定目录结构无效，请重新生成匹配的内容。`);
      }
      for (const category of payload.categories) {
        const entries = payload.entries[category.code];
        if (!Array.isArray(entries) || entries.length !== category.count
          || entries.some((entry) => entry.category !== category.code || typeof entry.id !== 'string')) {
          throw new Error(`${CONTENT_LABEL}游戏设定分类不完整：${category.code}。`);
        }
      }
      return payload;
    });
    settingsCatalogPromise = pending;
    void pending.catch(() => { if (settingsCatalogPromise === pending) settingsCatalogPromise = null; });
  }
  return settingsCatalogPromise;
}

export async function initializeBundledQuestContent(onState?: (state: QuestContentSyncState) => void) {
  onState?.({ status: 'checking', operation: 'startup', message: '正在检查任务内容…' });
  try {
    await Promise.all([readManifest(), readVersions()]);
    onState?.({ status: 'ready', operation: 'startup', message: '任务内容已就绪' });
  } catch (error) {
    onState?.({ status: 'error', operation: 'startup', error: error instanceof Error ? error.message : String(error) });
    throw error;
  }
}

export async function getQuestOfflineStatus(onState?: (state: QuestContentSyncState) => void): Promise<QuestOfflineStatus> {
  onState?.({ status: 'checking', operation: 'startup', message: '正在读取任务内容…' });
  const manifest = await readManifest();
  onState?.({ status: 'ready', operation: 'startup', message: '任务内容已就绪', questCount: manifest.questCount });
  return {
    supported: false,
    complete: true,
    installedPacks: 1,
    totalPacks: 1,
    questCount: manifest.questCount,
    compressedBytes: 0,
    latestSnapshot: manifest.latestSnapshot,
  };
}

export async function syncAllQuestContent(onState?: (state: QuestContentSyncState) => void, force?: boolean) {
  void force;
  await initializeBundledQuestContent(onState);
  return false;
}

export async function syncQuestContentPack(version: string, onState?: (state: QuestContentSyncState) => void, force?: boolean) {
  void version;
  return syncAllQuestContent(onState, force);
}

export async function readLocalQuestSummaries() {
  return (await readQuestCatalog()).quests;
}

export async function searchLocalQuestCatalog(options: LocalQuestCatalogOptions = {}): Promise<QuestCatalogResponse> {
  const query = options.query ?? '';
  if (!query.trim()) {
    const [catalog, versions, audioQuestIds] = await Promise.all([
      readQuestCatalog(),
      readVersions(),
      readQuestAudioPresence(),
    ]);
    return buildWebQuestCatalogResponse({ catalog, versions, audioQuestIds, options });
  }

  const payload = {
    query,
    version: options.version ?? 'all',
    page: options.page ?? 1,
    pageSize: options.pageSize ?? 30,
    taskType: options.taskType ?? 'all',
    seriesKeys: options.seriesKeys ?? [],
    ...(options.readingFilter ? { readingFilter: options.readingFilter } : {}),
  };
  return searchBrowserContent('quests', payload);
}

export async function readLocalQuestDetail(questId: number): Promise<QuestDetail | null> {
  if (!Number.isSafeInteger(questId) || questId <= 0) throw new Error(`任务编号无效，无法读取${CONTENT_LABEL}任务正文。`);
  const detail = await readJson<QuestDetail>(contentPath(`quests/${questId}.json`), '任务正文');
  if (!detail || detail.id !== questId || !Array.isArray(detail.dialogue) || !Array.isArray(detail.steps)) {
    throw new Error(`${CONTENT_LABEL}任务正文缺失或结构无效（任务 ${questId}），请重新生成完整内容。`);
  }
  return detail;
}

export async function lookupLocalGenshinTerm(query: string, { requireUnique = false } = {}): Promise<LocalGenshinTerm | null> {
  const normalized = query.trim().toLocaleLowerCase().replace(/\s+/g, ' ');
  if (!normalized) return null;
  if (!genshinTermsPromise) {
    const pending = readJson<GenshinTermSource>(
      contentPath('study-data/genshin-dictionary-words.source.json'),
      '原神专有名词词典',
    ).then((terms) => {
      if (!Array.isArray(terms) || (publicClientConfig.localMode ? terms.length === 0 : terms.length !== 7003)
        || terms.some((term) => !term || typeof term.id !== 'string' || typeof term.en !== 'string')) {
        throw new Error(`${CONTENT_LABEL}原神专有名词数据不完整，请重新生成匹配的 Web 内容。`);
      }
      return terms;
    });
    genshinTermsPromise = pending;
    void pending.catch(() => { if (genshinTermsPromise === pending) genshinTermsPromise = null; });
  }
  const terms = await genshinTermsPromise;
  const exact = (value: string | null | undefined) => value?.trim().toLocaleLowerCase().replace(/\s+/g, ' ') === normalized;
  const canonicalMatch = (item: GenshinTermSource[number]) => exact(item.en) || exact(item.zhCN);
  const aliasMatch = (item: GenshinTermSource[number]) => item.variants?.en?.some(exact);
  const matches = requireUnique ? terms.filter(item => canonicalMatch(item) || aliasMatch(item)) : null;
  const term = matches ? (matches.length === 1 ? matches[0] : null) : terms.find(canonicalMatch) ?? terms.find(aliasMatch);
  if (!term || !term.zhCN?.trim()) return null;
  return {
    id: term.id,
    en: term.en.trim(),
    zh: term.zhCN.trim(),
    ja: term.ja?.trim() || null,
    notesZh: term.notesZh?.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim() || null,
  };
}

export async function cacheQuestDetail(detail: QuestDetail) { void detail; }
export async function syncLocalGameSettings(force?: boolean) {
  void force;
  await readSettingsCatalog();
  return true;
}
export async function searchLocalGameSettings(options: LocalGameSettingsOptions = {}): Promise<GameSettingsResponse | null> {
  const query = options.query ?? '';
  if (!query.trim()) {
    const settings = await readSettingsCatalog();
    return buildWebGameSettingsResponse({ settings, options });
  }

  return searchBrowserContent('settings', {
    category: options.category ?? null,
    query,
    page: options.page ?? 1,
    pageSize: options.pageSize ?? 40,
  });
}
export async function readLocalGameSettingText(id: string, category: GameSettingReaderCategoryCode): Promise<LocalGameSettingText | null> {
  const catalog = await readSettingsCatalog();
  // The standalone public demo still ships the original, unsharded book pack.
  const legacy = publicClientConfig.localMode && !catalog.entries.profiles;
  if (legacy) console.info('[archive] Reading standalone v1 text pack');
  const shard = legacy ? null : await readJson<{generatedAt:string;entries:Record<string,GameSettingsResponse['entries'][number]>}>(contentPath(archiveBucket(id)), '设定正文');
  if (!legacy && (shard?.generatedAt !== catalog.generatedAt || shard?.entries?.[id]?.category !== category || !shard?.entries?.[id]?.contentByLanguage)) throw new Error('设定正文与目录不一致，请刷新后重试。');
  const entry = legacy ? (await readSettingsPayload()).entries[category]?.find((item) => item.id === id) : shard?.entries[id];
  if (!entry) return null;
  const texts = Object.entries(entry.contentByLanguage ?? {}).map(([language, localized]) => ({
    language: language as LocalGameSettingText['texts'][number]['language'],
    title: localized.title,
    content: localized.content,
  }));
  return { entry, texts };
}

export async function readLocalQuestVersions(
  options: Pick<LocalQuestCatalogOptions, 'archiveAccess' | 'accessThroughVersion'> = {},
): Promise<QuestCatalogResponse['versions']> {
  // Both the local catalog and production content use the shared response
  // shape; do not reintroduce legacy per-version access filtering here.
  void options;
  return readVersions();
}
