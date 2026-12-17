const VALID_CATEGORIES = new Set([
  'characters', 'npcs', 'skills', 'equipment', 'books', 'documents',
  'sceneTexts', 'interactions', 'system',
  'profiles', 'stories', 'constellations', 'outfits', 'wings', 'skins', 'relics', 'places', 'monsters', 'wildlife', 'domains', 'materials', 'recipes', 'specialties', 'questItems', 'gadgets', 'music', 'fishing', 'cards', 'namecards', 'furniture', 'suites', 'cinematics', 'subtitles', 'hangouts', 'commissions', 'achievements', 'tips', 'tutorials',
]);

function validateSettingsCatalog(settings) {
  if (!settings || settings.schemaVersion !== 1 || settings.game !== 'Genshin'
    || typeof settings.generatedAt !== 'string' || !settings.generatedAt
    || !Array.isArray(settings.categories) || !settings.categories.length
    || !settings.entries || typeof settings.entries !== 'object' || Array.isArray(settings.entries)) {
    throw new Error('游戏设定目录结构无效，请重新部署匹配的内容。');
  }
  let total = 0;
  for (const category of settings.categories) {
    const entries = settings.entries[category.code];
    if (!VALID_CATEGORIES.has(category.code) || !Array.isArray(entries)
      || !Number.isSafeInteger(category.count) || entries.length !== category.count
      || entries.some((entry) => !entry || entry.category !== category.code || typeof entry.id !== 'string'
        || Object.hasOwn(entry, 'contentByLanguage'))) {
      throw new Error(`游戏设定分类不完整：${category.code}。`);
    }
    total += entries.length;
  }
  if (Object.keys(settings.entries).length !== settings.categories.length
    || Object.keys(settings.entries).some((code) => !settings.categories.some((category) => category.code === code))) {
    throw new Error('游戏设定目录分类清单不一致。');
  }
  return total;
}

/** Build the no-query game-settings browser from a public static summary file. */
export function buildWebGameSettingsResponse({ settings, options = {} }) {
  if (typeof options.query === 'string' && options.query.trim()) {
    throw new Error('全文搜索由浏览器搜索 Worker 执行。');
  }
  const category = options.category ?? null;
  if (category !== null && (typeof category !== 'string' || !VALID_CATEGORIES.has(category))) {
    throw new Error('游戏设定分类无效。');
  }
  validateSettingsCatalog(settings);

  const page = Number.isSafeInteger(options.page) ? Math.max(1, Math.min(10_000, options.page)) : 1;
  const pageSize = Number.isSafeInteger(options.pageSize) ? Math.max(1, Math.min(100, options.pageSize)) : 40;
  const excludedIds = new Set(options.excludedEntryIds);
  const filteredByCategory = new Map(settings.categories.map(({ code }) => [code,
    excludedIds.size ? settings.entries[code].filter(({ id }) => !excludedIds.has(id)) : settings.entries[code],
  ]));
  const entries = [];
  for (const item of settings.categories) {
    if (category && item.code !== category) continue;
    entries.push(...filteredByCategory.get(item.code));
  }
  const total = entries.length;
  return {
    generatedAt: settings.generatedAt,
    game: 'Genshin',
    categories: settings.categories.map((item) => ({ ...item, count: filteredByCategory.get(item.code).length })),
    entries: entries.slice((page - 1) * pageSize, page * pageSize),
    pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
  };
}
