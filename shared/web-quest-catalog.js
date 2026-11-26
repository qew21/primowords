const VALID_TYPES = new Set(['AQ', 'LQ', 'WQ', 'EQ', 'IQ', 'Unknown']);

function validateReadingFilter(readingFilter) {
  if (readingFilter === undefined || readingFilter === null) return null;
  if (!readingFilter || !['unread', 'completed'].includes(readingFilter.mode)
    || !Array.isArray(readingFilter.ids) || readingFilter.ids.length > 5000
    || readingFilter.ids.some((id) => typeof id !== 'string' || !/^\d{1,12}$/u.test(id))) {
    throw new Error('阅读筛选参数无效，请刷新页面后重试。');
  }
  return { mode: readingFilter.mode, ids: new Set(readingFilter.ids) };
}

/**
 * Build the Web task directory from its public, versioned static catalog.
 * Text search is deliberately handled by an Edge Function instead.
 */
export function buildWebQuestCatalogResponse({ catalog, versions, audioQuestIds, options = {} }) {
  if (typeof options.query === 'string' && options.query.trim()) {
    throw new Error('全文搜索由浏览器搜索 Worker 执行。');
  }
  if (typeof options.version !== 'undefined' && (typeof options.version !== 'string' || options.version.length > 32)) {
    throw new Error('任务版本筛选无效。');
  }
  const version = options.version || 'all';
  const page = Number.isSafeInteger(options.page) ? Math.max(1, Math.min(10_000, options.page)) : 1;
  const pageSize = Number.isSafeInteger(options.pageSize) ? Math.max(1, Math.min(100, options.pageSize)) : 30;
  const requestedType = options.taskType || 'all';
  if (requestedType !== 'all' && !VALID_TYPES.has(requestedType)) throw new Error('任务类型筛选无效。');
  const seriesKeys = options.seriesKeys ?? [];
  if (!Array.isArray(seriesKeys) || seriesKeys.length > 100
    || seriesKeys.some((key) => typeof key !== 'string' || key.length > 128)) {
    throw new Error('任务系列筛选无效。');
  }
  if (!catalog || !Array.isArray(catalog.quests) || !Array.isArray(versions)
    || !(audioQuestIds instanceof Set)) {
    throw new Error('任务目录数据无效，请重新部署匹配的内容包。');
  }

  const readingFilter = validateReadingFilter(options.readingFilter);
  let quests = catalog.quests;
  if (version !== 'all') quests = quests.filter((quest) => quest.version === version);
  if (readingFilter) {
    quests = quests.filter((quest) => readingFilter.mode === 'completed'
      ? readingFilter.ids.has(String(quest.id))
      : !readingFilter.ids.has(String(quest.id)));
  }

  const typeCounts = new Map();
  const seriesFilters = new Map();
  for (const quest of quests) {
    const type = VALID_TYPES.has(quest.type) ? quest.type : 'Unknown';
    typeCounts.set(type, (typeCounts.get(type) ?? 0) + 1);
    if (!quest.seriesKey || !quest.seriesTitle) continue;
    const current = seriesFilters.get(quest.seriesKey);
    if (current) current.count += 1;
    else seriesFilters.set(quest.seriesKey, {
      key: quest.seriesKey,
      type,
      title: quest.seriesTitle,
      ...(quest.chapterNumber ? { chapterNumber: quest.chapterNumber } : {}),
      count: 1,
    });
  }

  if (requestedType !== 'all') quests = quests.filter((quest) => quest.type === requestedType);
  const selectedSeries = new Set(seriesKeys);
  if (selectedSeries.size) quests = quests.filter((quest) => Boolean(quest.seriesKey && selectedSeries.has(quest.seriesKey)));

  const total = quests.length;
  const pageQuests = quests.slice((page - 1) * pageSize, page * pageSize);
  return {
    generatedAt: catalog.generatedAt,
    latestSnapshot: catalog.latestSnapshot,
    archiveAccess: true,
    favoritesAccess: true,
    accessThroughVersion: catalog.latestSnapshot,
    versions,
    filters: {
      types: [...typeCounts].map(([type, count]) => ({ type, count })),
      series: [...seriesFilters.values()],
    },
    quests: pageQuests.map((quest) => ({ ...quest, hasAudio: audioQuestIds.has(quest.id) })),
    pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
  };
}
