import type { GameSettingsResponse, QuestCatalogResponse } from '../types/genshin';
import type { GameContentSearchOptions, GameContentSearchResponse } from './game-content-search-results.types';
import type { LocalGameSettingsOptions, LocalQuestCatalogOptions } from './quest-content-store.types';
import { publicClientConfig } from './public-client-config';

type StorySearchPage = { hits: { questId: number; version: string; titleMatch: boolean }[]; totalHits: number };
type Query = { query: string; page: number; pageSize: number };
type SearchRequests = {
  all: Query & Pick<GameContentSearchOptions, 'filters' | 'audioOnly'>;
  quests: Query & Pick<LocalQuestCatalogOptions, 'version' | 'taskType' | 'seriesKeys' | 'readingFilter'>;
  settings: Query & { category: LocalGameSettingsOptions['category'] | null };
  voices: Query;
};
type SearchResults = {
  all: GameContentSearchResponse;
  quests: QuestCatalogResponse;
  settings: GameSettingsResponse;
  voices: GameContentSearchResponse['voices'];
};
type WorkerReply = { id: number } & ({ result: unknown } | { error: string });

const contentRevision = publicClientConfig.contentRevision;
import { webContentUrl } from './web-content-url.web';
const pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
let worker: Worker | null = null;
let nextId = 0;

function getWorker() {
  if (worker) return worker;
  if (!/^[a-f0-9]{20}$/.test(contentRevision)) {
    throw new Error('本地搜索内容版本未配置，请重新部署完整的 Web 内容包。');
  }
  if (typeof Worker === 'undefined') {
    throw new Error('当前浏览器不支持本地搜索，请使用新版 Chrome。');
  }
  const instance = new Worker(webContentUrl(contentRevision, 'browser-search/worker.js'), { type: 'module' });
  const reset = () => {
    if (worker !== instance) return;
    worker = null;
    instance.terminate();
    const error = new Error('本地搜索无法启动或已中断，请重试。若持续失败，请检查 Web 内容版本并更新浏览器。');
    for (const request of pending.values()) request.reject(error);
    pending.clear();
  };
  instance.addEventListener('error', reset);
  instance.addEventListener('messageerror', reset);
  instance.addEventListener('message', ({ data }: MessageEvent<WorkerReply>) => {
    const request = pending.get(data.id);
    if (!request) return;
    pending.delete(data.id);
    if ('error' in data) request.reject(new Error(data.error));
    else request.resolve(data.result);
  });
  worker = instance;
  return instance;
}

/** Shared local search entry point for Web UI and other browser clients. */
export function searchBrowserContent(scope: 'quests', payload: SearchRequests['quests'] & {
  storyCandidates: { versions: string[]; offset: number; limit: number };
}): Promise<{ storyCandidates: StorySearchPage } | QuestCatalogResponse>;
export function searchBrowserContent<Scope extends keyof SearchRequests>(
  scope: Scope,
  payload: SearchRequests[Scope],
): Promise<SearchResults[Scope]>;
export async function searchBrowserContent(scope: keyof SearchRequests, payload: SearchRequests[keyof SearchRequests]): Promise<unknown> {
  const instance = getWorker();
  const id = ++nextId;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    try {
      instance.postMessage({ id, scope, payload });
    } catch (error) {
      pending.delete(id);
      reject(error);
    }
  });
}
