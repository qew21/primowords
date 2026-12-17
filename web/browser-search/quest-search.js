export const QUEST_TYPES = new Set(['AQ', 'LQ', 'WQ', 'EQ', 'IQ', 'Unknown']);

export function normalizeSearch(value) {
  return value.toLocaleLowerCase().replace(/[^\p{L}\p{N}']+/gu, ' ').trim();
}

function trimSearchSnippet(value, query, limit = 180) {
  const compact = value.replace(/\s+/g, ' ').trim();
  if (compact.length <= limit) return compact;
  const lower = compact.toLocaleLowerCase();
  const matchIndex = query.split(' ').filter(Boolean).reduce((found, term) => {
    if (found >= 0) return found;
    return lower.indexOf(term);
  }, -1);
  const start = Math.max(0, (matchIndex < 0 ? 0 : matchIndex) - Math.floor(limit / 3));
  const end = Math.min(compact.length, start + limit);
  return `${start > 0 ? '…' : ''}${compact.slice(start, end)}${end < compact.length ? '…' : ''}`;
}

function findQuestSearchMatch(quest, query, catalogEntry) {
  const metadata = [
    { field: 'title', value: quest.title },
    { field: 'description', value: quest.description },
    { field: 'chapter', value: quest.chapterNumber ?? catalogEntry?.chapterNumber },
    { field: 'series', value: quest.seriesTitle ?? catalogEntry?.seriesTitle },
    { field: 'parent', value: quest.parentTitle ?? catalogEntry?.parentTitle },
  ];
  const includes = (value) => normalizeSearch(value ?? '').includes(query);
  for (const candidate of metadata) {
    const en = candidate.value?.en ?? '';
    const zh = candidate.value?.zh ?? '';
    if (includes(en) || includes(zh)) {
      return {
        query,
        section: 'metadata',
        field: candidate.field,
        en: trimSearchSnippet(en, query),
        zh: trimSearchSnippet(zh, query),
      };
    }
  }

  for (const line of quest.dialogue) {
    const roleMatches = [line.role.en, line.role.zh, line.fallbackRole].some(includes);
    const textMatches = [line.text.en, line.text.zh].some(includes);
    if (!roleMatches && !textMatches) continue;
    return {
      query,
      section: 'dialogue',
      field: roleMatches ? 'role' : 'dialogue',
      itemId: String(line.id),
      role: line.role,
      en: trimSearchSnippet(line.text.en, query),
      zh: trimSearchSnippet(line.text.zh, query),
    };
  }
  for (const step of quest.steps) {
    if (!includes(step.text.en) && !includes(step.text.zh)) continue;
    return {
      query, section: 'metadata', field: 'step', itemId: String(step.id),
      en: trimSearchSnippet(step.text.en, query), zh: trimSearchSnippet(step.text.zh, query),
    };
  }
  const scene = quest.sceneSummary ?? catalogEntry?.sceneSummary;
  if (includes(scene)) {
    return { query, section: 'metadata', field: 'scene', en: trimSearchSnippet(scene, query), zh: '' };
  }
  return undefined;
}

function compareVersionsDescending(left, right) {
  if (left === 'unknown') return 1;
  if (right === 'unknown') return -1;
  return right.localeCompare(left, undefined, { numeric: true });
}

function summarizeQuestRoles(quest) {
  const roles = new Map();
  quest.dialogue.forEach((line, index) => {
    const en = line.role.en.trim();
    const zh = line.role.zh.trim();
    if (!en && !zh) return;
    const key = normalizeSearch(en || zh);
    const current = roles.get(key);
    if (current) {
      current.count += 1;
      if (!current.role.en && en) current.role.en = en;
      if (!current.role.zh && zh) current.role.zh = zh;
      return;
    }
    roles.set(key, { role: { en, zh }, count: 1, firstIndex: index });
  });
  return [...roles.values()]
    .sort((left, right) => right.count - left.count || left.firstIndex - right.firstIndex)
    .map((item) => item.role);
}

function validateReadingFilter(readingFilter) {
  if (readingFilter === undefined || readingFilter === null) return null;
  if (!readingFilter || !['unread', 'completed'].includes(readingFilter.mode)
    || !Array.isArray(readingFilter.ids) || readingFilter.ids.length > 5000
    || readingFilter.ids.some((id) => typeof id !== 'string' || !/^\d{1,12}$/.test(id))) {
    throw new Error('阅读筛选参数无效，请刷新页面后重试。');
  }
  return { mode: readingFilter.mode, ids: new Set(readingFilter.ids) };
}

// Agent queries only need identifiers for ranking. Keep catalog order inside
// each version, even when the catalog interleaves quests from different versions.
function searchStoryCandidates(options, query, catalog, searchIndex) {
  const { versions, offset, limit } = options ?? {};
  if (!query || !Array.isArray(versions) || !versions.length
    || versions.some(v => typeof v !== 'string' || !v || v === 'all' || v.length > 32)
    || new Set(versions).size !== versions.length || !Number.isSafeInteger(offset) || offset < 0
    || !Number.isSafeInteger(limit) || limit < 1 || offset + limit > 100) {
    throw new Error('剧情候选搜索范围或分页无效。');
  }
  const byVersion = new Map(versions.map(version => [version, []]));
  let totalHits = 0;
  for (const quest of catalog.quests) {
    const bucket = byVersion.get(quest.version);
    if (!bucket || !searchIndex.get(quest.id).includes(query)) continue;
    totalHits++;
    if (bucket.length < offset + limit) bucket.push(quest);
  }
  const hits = [...byVersion.values()].flat().slice(offset, offset + limit).map(({ id, version, title }) => ({
    questId: id,
    version,
    titleMatch: [title.en, title.zh].some(value => normalizeSearch(value).includes(query)),
  }));
  return { storyCandidates: { hits, totalHits } };
}

export async function searchQuestCatalog({ request, payload, catalog, searchIndex, audioQuestIds, loadDetail, combined }) {
  if (typeof payload.query !== 'string' || Array.from(payload.query).length > 100) {
    throw new Error('搜索词最多支持 100 个字符。');
  }
  const query = normalizeSearch(payload.query);
  if (payload.storyCandidates !== undefined) {
    return searchStoryCandidates(payload.storyCandidates, query, catalog, searchIndex);
  }
  if (typeof payload.version !== 'undefined' && (typeof payload.version !== 'string' || payload.version.length > 32)) {
    throw new Error('任务版本筛选无效。');
  }
  const version = payload.version || 'all';
  const page = Number.isSafeInteger(payload.page) ? Math.max(1, Math.min(10_000, payload.page)) : 1;
  const pageSize = Number.isSafeInteger(payload.pageSize) ? Math.max(1, Math.min(100, payload.pageSize)) : 30;
  const requestedType = payload.taskType || 'all';
  if (requestedType !== 'all' && !QUEST_TYPES.has(requestedType)) throw new Error('任务类型筛选无效。');
  const seriesKeys = payload.seriesKeys ?? [];
  if (!Array.isArray(seriesKeys) || seriesKeys.length > 100
    || seriesKeys.some((key) => typeof key !== 'string' || key.length > 128)) {
    throw new Error('任务系列筛选无效。');
  }
  const readingFilter = validateReadingFilter(payload.readingFilter);
  const completedIds = readingFilter?.ids;

  let quests = catalog.quests;
  if (version !== 'all') quests = quests.filter((quest) => quest.version === version);
  if (query) quests = quests.filter((quest) => searchIndex.get(quest.id).includes(query));
  if (readingFilter) {
    quests = quests.filter((quest) => readingFilter.mode === 'completed'
      ? completedIds.has(String(quest.id))
      : !completedIds.has(String(quest.id)));
  }

  const typeCounts = new Map();
  const seriesFilters = new Map();
  for (const quest of quests) {
    const type = QUEST_TYPES.has(quest.type) ? quest.type : 'Unknown';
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
  if (combined) {
    for (const [type, count] of typeCounts) combined.facetCounts[`quest:${type}`] = count;
    const priority = [];
    const remaining = [];
    for (const quest of quests) {
      const type = QUEST_TYPES.has(quest.type) ? quest.type : 'Unknown';
      const hasAudio = audioQuestIds.has(quest.id);
      if (!combined.includes('quest', type) || (combined.audioOnly && !hasAudio)) continue;
      const bucket = hasAudio && (type === 'AQ' || type === 'LQ') ? priority : remaining;
      bucket.push(quest);
    }
    quests = priority.concat(remaining);
  }

  if (combined && query) {
    const title = payload.query.trim().toLowerCase();
    const exact = quest => quest.title.en.trim().toLowerCase() === title || quest.title.zh.trim().toLowerCase() === title;
    quests = quests.filter(exact).concat(quests.filter(quest => !exact(quest)));
  }
  const versionCounts = new Map();
  for (const quest of catalog.quests) versionCounts.set(quest.version, (versionCounts.get(quest.version) ?? 0) + 1);
  const versionMetadata = new Map(catalog.versions.map((item) => [item.version, item]));
  const versions = [...versionCounts.entries()]
    .sort(([left], [right]) => compareVersionsDescending(left, right))
    .map(([itemVersion, questCount]) => ({
      version: itemVersion,
      date: versionMetadata.get(itemVersion)?.date ?? '',
      addedCount: versionMetadata.get(itemVersion)?.addedCount ?? questCount,
      questCount,
    }));

  const total = quests.length;
  const pageQuests = quests.slice((page - 1) * pageSize, page * pageSize);
  const pageDetails = query ? await Promise.all(pageQuests.map((quest) => loadDetail(request, quest.id))) : [];
  const results = pageQuests.map((quest, index) => {
    const detail = pageDetails[index];
    const match = detail ? findQuestSearchMatch(detail, query, quest) : undefined;
    if (query && !match) throw new Error(`Search index and quest detail disagree for quest ${quest.id}; rebuild and redeploy the Web content package.`);
    return {
      ...quest,
      ...(detail ? { roleSummary: summarizeQuestRoles(detail) } : {}),
      hasAudio: audioQuestIds.has(quest.id),
      ...(match ? { searchMatch: match } : {}),
    };
  });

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
    quests: results,
    pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
  };
}
