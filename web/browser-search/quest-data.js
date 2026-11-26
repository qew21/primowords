import { WEB_CONTENT_REVISION } from './content-revision.js';
import { readJsonAsset } from './content-asset-reader.js';

export { readJsonAsset };

const detailCache = new Map();
const MAX_CACHED_DETAILS = 60;
let datasetPromise = null;
let catalogPromise = null;
let audioPresencePromise = null;

export async function loadQuestDataset(request) {
  if (!datasetPromise) {
    const pending = (async () => {
      const [catalog, manifest] = await Promise.all([
        loadQuestCatalog(request),
        readJsonAsset(request, 'manifest.json'),
      ]);

      if (catalog?.schemaVersion !== 1 || !Array.isArray(catalog.quests) || !Array.isArray(catalog.versions)
        || typeof catalog.latestSnapshot !== 'string' || !catalog.latestSnapshot) {
        throw new Error('static content quest catalog schema is invalid; rebuild the Web content package.');
      }
      if (manifest?.schemaVersion !== 1 || manifest.revision !== WEB_CONTENT_REVISION
        || !Array.isArray(manifest.searchShards) || !manifest.searchShards.length
        || manifest.questCount !== catalog.quests.length) {
        throw new Error('static content quest search manifest does not match the catalog; rebuild and redeploy the Web content package.');
      }
      const audioQuestIds = await getQuestAudioPresence(request, catalog);
      const searchIndex = new Map();
      for (const shardName of manifest.searchShards) {
        if (typeof shardName !== 'string' || !/^search-index\/\d{4}\.json$/.test(shardName)) {
          throw new Error('static content search manifest contains an unsafe shard path.');
        }
        const shard = await readJsonAsset(request, shardName, { cache: false });
        if (shard?.schemaVersion !== 1 || !Array.isArray(shard.quests)) {
          throw new Error(`static content search shard is invalid: ${shardName}`);
        }
        for (const item of shard.quests) {
          if (!item || !Number.isSafeInteger(item.id) || item.id <= 0 || typeof item.text !== 'string' || searchIndex.has(item.id)) {
            throw new Error(`static content search shard contains an invalid or duplicate quest entry: ${shardName}`);
          }
          searchIndex.set(item.id, item.text);
        }
      }

      if (searchIndex.size !== manifest.questCount) {
        throw new Error(`static content search index has ${searchIndex.size} entries but the manifest requires ${manifest.questCount}.`);
      }
      const catalogIds = new Set();
      for (const quest of catalog.quests) {
        if (!quest || !Number.isSafeInteger(quest.id) || quest.id <= 0 || catalogIds.has(quest.id)) {
          throw new Error('static content quest catalog contains an invalid or duplicate quest ID.');
        }
        catalogIds.add(quest.id);
        if (!searchIndex.has(quest.id)) throw new Error(`static content search index is missing quest ${quest.id}.`);
      }
      for (const id of searchIndex.keys()) {
        if (!catalogIds.has(id)) throw new Error(`static content search index contains quest ${id}, which is absent from the catalog.`);
      }

      return {
        catalog,
        searchIndex,
        audioQuestIds,
      };
    })();
    datasetPromise = pending;
    void pending.catch(() => {
      if (datasetPromise === pending) datasetPromise = null;
    });
  }
  return datasetPromise;
}

async function getQuestAudioPresence(request, catalog) {
  const hasAudioFlags = catalog.quests.map((quest) => quest?.hasAudio);
  if (hasAudioFlags.some((value) => typeof value === 'boolean')) {
    if (hasAudioFlags.some((value) => typeof value !== 'boolean')) {
      throw new Error('Task catalog contains an incomplete audio availability summary.');
    }
    return new Set(catalog.quests.filter((quest) => quest.hasAudio).map((quest) => quest.id));
  }

  if (!audioPresencePromise) {
    const pending = readJsonAsset(request, 'audio-presence.json').then((audioPresence) => {
      if (audioPresence?.schemaVersion !== 1 || !Array.isArray(audioPresence.questIds)
        || audioPresence.questIds.some((id) => !Number.isSafeInteger(id) || id <= 0)) {
        throw new Error('static content audio-presence data is invalid; rebuild the Web content package.');
      }
      return new Set(audioPresence.questIds);
    });
    audioPresencePromise = pending;
    void pending.catch(() => {
      if (audioPresencePromise === pending) audioPresencePromise = null;
    });
  }
  return audioPresencePromise;
}

export async function loadQuestCatalog(request) {
  if (!catalogPromise) {
    const pending = readJsonAsset(request, 'catalog.json').then((catalog) => {
      if (catalog?.schemaVersion !== 1 || !Array.isArray(catalog.quests) || !Array.isArray(catalog.versions)
        || typeof catalog.latestSnapshot !== 'string' || !catalog.latestSnapshot) {
        throw new Error('static content quest catalog schema is invalid; rebuild the Web content package.');
      }
      return catalog;
    });
    catalogPromise = pending;
    void pending.catch(() => {
      if (catalogPromise === pending) catalogPromise = null;
    });
  }
  return catalogPromise;
}

export async function readQuestDetail(request, questId) {
  if (!Number.isSafeInteger(questId) || questId <= 0) throw new Error('Invalid quest ID.');
  const cached = detailCache.get(questId);
  if (cached) {
    detailCache.delete(questId);
    detailCache.set(questId, cached);
    return cached;
  }

  const detail = await readJsonAsset(request, `quests/${questId}.json`, { cache: false });
  if (!detail || detail.id !== questId || !Array.isArray(detail.dialogue) || !Array.isArray(detail.steps)) {
    throw new Error(`static content quest detail is missing or invalid for quest ${questId}.`);
  }
  detailCache.set(questId, detail);
  while (detailCache.size > MAX_CACHED_DETAILS) detailCache.delete(detailCache.keys().next().value);
  return detail;
}

export function getWebContentRevision() {
  return WEB_CONTENT_REVISION;
}
