import { readJsonAsset } from './quest-data.js';
import { normalizeSearch } from './quest-search.js';
import { searchSnippet } from './search-snippet.js';

export const SETTING_CATEGORIES = new Set([
  'characters', 'npcs', 'skills', 'equipment', 'books', 'documents',
  'sceneTexts', 'interactions', 'system',
  'profiles', 'stories', 'constellations', 'outfits', 'wings', 'skins', 'relics', 'places', 'monsters', 'wildlife', 'domains', 'materials', 'recipes', 'specialties', 'questItems', 'gadgets', 'music', 'fishing', 'cards', 'namecards', 'furniture', 'suites', 'cinematics', 'subtitles', 'hangouts', 'commissions', 'achievements', 'tips', 'tutorials',
]);
let settingsSearchPromise = null;

async function loadSettingsSearchIndex(request) {
  if (settingsSearchPromise) return settingsSearchPromise;
  const pending = (async () => {
    const manifest = await readJsonAsset(request, 'manifest.json');
    const categories = manifest?.settingsCategories;
    const shardNames = manifest?.settingsSearchShards;
    if (manifest?.schemaVersion !== 1 || typeof manifest.settingsGeneratedAt !== 'string'
      || !manifest.settingsGeneratedAt || !Array.isArray(categories) || !categories.length
      || manifest.settingsSearchSchemaVersion !== 2
      || !Array.isArray(shardNames) || !shardNames.length
      || !Number.isSafeInteger(manifest.settingsSearchEntryCount) || manifest.settingsSearchEntryCount < 1) {
      throw new Error('static content settings search manifest is missing or invalid; rebuild and redeploy the Web content package.');
    }
    for (const category of categories) {
      if (!SETTING_CATEGORIES.has(category?.code) || !Number.isSafeInteger(category.count) || category.count < 0) {
        throw new Error('static content settings search manifest contains an invalid category.');
      }
    }

    const searchableEntries = [];
    const seen = new Set();
    const categoryCounts = new Map(categories.map((category) => [category.code, 0]));
    for (const shardName of shardNames) {
      if (typeof shardName !== 'string' || !/^settings-search-index\/\d{4}\.json$/.test(shardName)) {
        throw new Error('static content settings search manifest contains an unsafe shard path.');
      }
      const shard = await readJsonAsset(request, shardName);
      if (shard?.schemaVersion !== 2 || !Array.isArray(shard.entries)) {
        throw new Error(`static content settings search shard is invalid: ${shardName}`);
      }
      for (const indexed of shard.entries) {
        const entry = indexed?.summary;
        const languageContent = indexed?.contentByLanguage ?? {};
        if (!entry || Object.hasOwn(entry, 'contentByLanguage')
          || typeof entry.id !== 'string' || !SETTING_CATEGORIES.has(entry.category)
          || typeof entry.en !== 'string' || typeof entry.zh !== 'string'
          || typeof indexed.searchText !== 'string'
          || !languageContent || typeof languageContent !== 'object' || Array.isArray(languageContent)) {
          throw new Error(`static content settings search shard contains an invalid entry: ${shardName}`);
        }
        for (const [language, localized] of Object.entries(languageContent)) {
          if (!['EN', 'CHS'].includes(language) || !localized
            || typeof localized.title !== 'string' || typeof localized.content !== 'string') {
            throw new Error(`static content settings search shard contains invalid localized text: ${shardName}`);
          }
        }
        const category = categories.find((item) => item.code === entry.category);
        if (!category) throw new Error(`static content settings search entry has an unknown category: ${entry.category}`);
        const key = `${entry.category}\0${entry.id}`;
        if (seen.has(key)) throw new Error(`static content settings search index contains a duplicate entry: ${entry.category}/${entry.id}`);
        seen.add(key);
        categoryCounts.set(entry.category, categoryCounts.get(entry.category) + 1);

        const restoredEntry = {
          ...entry,
          ...(Object.keys(languageContent).length ? { contentByLanguage: languageContent } : {}),
        };
        searchableEntries.push({ entry: restoredEntry, normalizedText: indexed.searchText });
      }
    }
    if (searchableEntries.length !== manifest.settingsSearchEntryCount
      || categories.some((category) => categoryCounts.get(category.code) !== category.count)) {
      throw new Error('static content settings search index does not match the manifest entry counts.');
    }
    return { generatedAt: manifest.settingsGeneratedAt, categories, searchableEntries };
  })();
  settingsSearchPromise = pending;
  void pending.catch(() => { if (settingsSearchPromise === pending) settingsSearchPromise = null; });
  return pending;
}

function buildSearchMatch(entry, query) {
  if (normalizeSearch(`${entry.en} ${entry.zh}`).includes(query)) {
    return { query, field: 'title', en: entry.en, zh: entry.zh };
  }
  const texts = Object.entries(entry.contentByLanguage ?? {});
  const english = texts.find(([language, localized]) => language === 'EN' && normalizeSearch(`${localized.title} ${localized.content}`).includes(query));
  const chinese = texts.find(([language, localized]) => language === 'CHS' && normalizeSearch(`${localized.title} ${localized.content}`).includes(query));
  if (english || chinese) return {
    query,
    field: 'content',
    ...(english ? { en: searchSnippet(`${english[1].title} ${english[1].content}`, query) } : {}),
    ...(chinese ? { zh: searchSnippet(`${chinese[1].title} ${chinese[1].content}`, query) } : {}),
  };
  return { query, field: 'metadata', zh: [entry.kind, entry.meta].filter(Boolean).join(' · ') };
}

export async function searchGameSettings(request, payload, combined) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('游戏设定搜索请求格式无效。');
  if (typeof payload.query !== 'string' || Array.from(payload.query).length > 100) throw new Error('搜索词最多支持 100 个字符。');
  if (payload.category !== undefined && payload.category !== null
    && (typeof payload.category !== 'string' || !SETTING_CATEGORIES.has(payload.category))) {
    throw new Error('游戏设定分类无效。');
  }
  const page = Number.isSafeInteger(payload.page) ? Math.max(1, Math.min(10_000, payload.page)) : 1;
  const pageSize = Number.isSafeInteger(payload.pageSize) ? Math.max(1, Math.min(100, payload.pageSize)) : 40;
  const query = normalizeSearch(payload.query);
  const { generatedAt, categories, searchableEntries } = await loadSettingsSearchIndex(request);
  const start = (page - 1) * pageSize;
  const exact = [];
  const rest = [];
  const title = payload.query.trim().toLowerCase();
  let total = 0;
  for (const indexed of searchableEntries) {
    const { entry } = indexed;
    if (payload.category && entry.category !== payload.category) continue;
    if (query && !indexed.normalizedText.includes(query)) continue;
    if (combined) {
      const key = `setting:${entry.category}`;
      combined.facetCounts[key] = (combined.facetCounts[key] ?? 0) + 1;
      if (!combined.includes('setting', entry.category)) continue;
    }
    const batch = title && (entry.zh.trim().toLowerCase() === title || entry.en.trim().toLowerCase() === title) ? exact : rest;
    if (batch.length < start + pageSize) batch.push(entry);
    total++;
  }
  const entries = exact.concat(rest).slice(start, start + pageSize).map(entry => {
    const summary = { ...entry };
    delete summary.contentByLanguage;
    return query ? { ...summary, searchMatch: buildSearchMatch(entry, query) } : summary;
  });
  return {
    generatedAt,
    game: 'Genshin',
    categories,
    entries,
    pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
  };
}
