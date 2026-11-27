import { readJsonAsset } from './quest-data.js';
import { normalizeSearch } from './quest-search.js';
import { searchSnippet } from './search-snippet.js';

export const VOICE_KINDS = new Set(['character', 'battle']);
let voiceSearchPromise = null;

function loadVoiceSearchIndex(request) {
  if (voiceSearchPromise) return voiceSearchPromise;
  const pending = (async () => {
    const manifest = await readJsonAsset(request, 'manifest.json');
    if (manifest?.schemaVersion !== 1 || manifest.voiceSearchSchemaVersion !== 2
      || !Array.isArray(manifest.voiceSearchShards)
      || manifest.voiceSearchShards.length === 0 || !Number.isSafeInteger(manifest.voiceSearchEntryCount)
      || manifest.voiceSearchEntryCount < 1) {
      throw new Error('static content voice search manifest is missing or invalid; rebuild and redeploy the Web content package.');
    }
    const entries = [];
    const seen = new Set();
    for (const shardName of manifest.voiceSearchShards) {
      if (typeof shardName !== 'string' || !/^voice-search-index\/\d{4}\.json$/.test(shardName)) {
        throw new Error('static content voice search manifest contains an unsafe shard path.');
      }
      const shard = await readJsonAsset(request, shardName);
      if (shard?.schemaVersion !== 2 || !Array.isArray(shard.entries)) {
        throw new Error(`static content voice search shard is invalid: ${shardName}`);
      }
      for (const entry of shard.entries) {
        if (!entry || !VOICE_KINDS.has(entry.voiceKind)
          || typeof entry.characterId !== 'string' || typeof entry.lineId !== 'string'
          || !entry.name || typeof entry.section !== 'string'
          || typeof entry.en !== 'string' || typeof entry.zh !== 'string'
          || typeof entry.searchText !== 'string') {
          throw new Error(`static content voice search shard contains an invalid entry: ${shardName}`);
        }
        const key = `${entry.voiceKind}\0${entry.characterId}\0${entry.lineId}`;
        if (seen.has(key)) throw new Error(`static content voice search index contains a duplicate line: ${entry.voiceKind}/${entry.characterId}/${entry.lineId}`);
        seen.add(key);
        entries.push(entry);
      }
    }
    if (entries.length !== manifest.voiceSearchEntryCount) {
      throw new Error(`static content voice search index has ${entries.length} lines but the manifest requires ${manifest.voiceSearchEntryCount}.`);
    }
    return entries;
  })();
  voiceSearchPromise = pending;
  void pending.catch(() => { if (voiceSearchPromise === pending) voiceSearchPromise = null; });
  return pending;
}

export async function searchGameVoices(request, payload, combined) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)
    || typeof payload.query !== 'string' || !payload.query.trim() || Array.from(payload.query).length > 100) {
    throw new Error('语音搜索需要有效的中文或英文文本（最多 100 个字符）。');
  }
  const query = normalizeSearch(payload.query);
  if (!query) throw new Error('语音搜索需要有效的中文或英文文本。');
  const page = Number.isSafeInteger(payload.page) ? Math.max(1, Math.min(10_000, payload.page)) : 1;
  const pageSize = Number.isSafeInteger(payload.pageSize) ? Math.max(1, Math.min(100, payload.pageSize)) : 15;
  const voiceEntries = await loadVoiceSearchIndex(request);

  const start = (page - 1) * pageSize;
  let total = 0;
  const items = [];
  for (const entry of voiceEntries) {
    if (!entry.searchText.includes(query)) continue;
    if (combined) {
      const key = `voice:${entry.voiceKind}`;
      combined.facetCounts[key] = (combined.facetCounts[key] ?? 0) + 1;
      if (!combined.includes('voice', entry.voiceKind)) continue;
    }
    if (total >= start && items.length < pageSize) items.push({
      voiceKind: entry.voiceKind,
      characterId: entry.characterId,
      lineId: entry.lineId,
      name: entry.name,
      section: entry.section,
      query: payload.query,
      en: searchSnippet(entry.en, query),
      zh: searchSnippet(entry.zh, query),
    });
    total += 1;
  }
  return { total, totalPages: Math.ceil(total / pageSize), items };
}
