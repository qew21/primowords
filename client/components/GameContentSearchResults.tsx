import { ArchiveThumbnail } from './ArchiveThumbnail';
import { recordAppLog } from '../lib/app-logger';
import { useAppPreferences } from '../lib/app-preferences';
import { ReaderControlIcon } from './ReaderControlIcon';
import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import { ActivityIndicator, FlatList, Keyboard, Modal, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { searchGameContent } from '../lib/game-content-search-results';
import { gameSettingLabels, questTypeLabels } from './game-labels';
import { gameSettingAction } from '../lib/game-settings-navigation';
import type { GameSettingCategoryCode, GameSettingEntry, GameVoiceSearchMatch, QuestSummary } from '../types/genshin';
import type { GameContentFilterKey } from '../lib/game-content-search-results.types';
import { ContentSearchText } from './ContentSearchText';
import { useAppTheme, useThemeStyles } from './AppThemeProvider';
import { borderRadius, spacing, surfaceRadius, typography, type ThemePalette } from '../theme';


type SearchResult = { kind: 'quest'; value: QuestSummary } | { kind: 'setting'; value: GameSettingEntry } | { kind: 'voice'; value: GameVoiceSearchMatch };
export type GameContentSearchSession = {
  key: string;
  results: SearchResult[];
  counts: { quests: number; settings: number };
  facets: Partial<Record<GameContentFilterKey, number>>;
  page: number;
  hasMore: boolean;
  failed: boolean;
  scrollOffset: number;
};
type SearchProps = {
  header: React.ReactElement; query: string;
  onOpenQuest: (quest: QuestSummary) => void;
  onOpenSetting: (entry: GameSettingEntry) => void;
  onOpenVoice: (match: GameVoiceSearchMatch) => void;
  archiveAccess: boolean; favoritesAccess: boolean; accessThroughVersion: string;
  filters: GameContentFilterKey[]; audioOnly: boolean;
  onApplyFilters: (filters: GameContentFilterKey[], audioOnly: boolean) => void;
  sessionRef: MutableRefObject<GameContentSearchSession | null>;
};

function searchSessionKey({ query, archiveAccess, favoritesAccess, accessThroughVersion, filters, audioOnly }: SearchProps) {
  return JSON.stringify([query, archiveAccess, favoritesAccess, accessThroughVersion, [...filters].sort(), audioOnly]);
}

export function GameContentSearchResults(props: SearchProps) {
  return <SearchResultsList key={searchSessionKey(props)} {...props} />;
}

function SearchResultsList({ header, query, onOpenQuest, onOpenSetting, onOpenVoice, archiveAccess, favoritesAccess, accessThroughVersion, filters, audioOnly, onApplyFilters, sessionRef }: SearchProps) {
  const styles = useThemeStyles(createStyles);
  const { colors } = useAppTheme();
  const { locale } = useAppPreferences();
  const english = locale === 'en';
  const insets = useSafeAreaInsets();
  const sessionKey = searchSessionKey({ query, archiveAccess, favoritesAccess, accessThroughVersion, filters, audioOnly, header, onOpenQuest, onOpenSetting, onOpenVoice, onApplyFilters, sessionRef });
  const initialSession = useRef(sessionRef.current?.key === sessionKey ? sessionRef.current : null).current;
  const [results, setResults] = useState<SearchResult[]>(initialSession?.results ?? []);
  const [counts, setCounts] = useState(initialSession?.counts ?? { quests: 0, settings: 0 });
  const [facets, setFacets] = useState(initialSession?.facets ?? {});
  const [page, setPage] = useState(initialSession?.page ?? 0);
  const [hasMore, setHasMore] = useState(initialSession?.hasMore ?? false);
  const [loading, setLoading] = useState(!initialSession);
  const [loadingMore, setLoadingMore] = useState(false);
  const [failed, setFailed] = useState(initialSession?.failed ?? false);
  const [filterOpen, setFilterOpen] = useState(false);
  const resultsRef = useRef(results);
  const initialScrollOffset = useRef(initialSession?.scrollOffset ?? 0).current;
  const scrollOffset = useRef(initialScrollOffset);
  const userScrolled = useRef(false);
  const request = useRef({ generation: 0 });
  const loadingRef = useRef(false);
  const load = useCallback(async (nextPage: number) => {
    const id = ++request.current.generation;
    loadingRef.current = true;
    if (!query.trim()) {
      resultsRef.current = [];
      setLoading(false);
      setLoadingMore(false);
      setResults([]);
      setCounts({ quests: 0, settings: 0 });
      setFacets({});
      setPage(0);
      setHasMore(false);
      setFailed(false);
      loadingRef.current = false;
      sessionRef.current = null;
      return;
    }
    if (nextPage === 1) { setLoading(true); setResults([]); setCounts({ quests: 0, settings: 0 }); setFacets({}); }
    else setLoadingMore(true);
    setFailed(false);
    try {
      const { quests, settings, voices, facetCounts } = await searchGameContent({
        query,
        page: nextPage,
        pageSize: 15,
        archiveAccess,
        favoritesAccess,
        accessThroughVersion,
        filters,
        audioOnly,
      });
      if (id !== request.current.generation) return;
      const merged: SearchResult[] = [];
      // Both data sources rank quests before paging. Give the first three
      // voiced story quests room at the top, then alternate sources.
      const featured = nextPage === 1
        ? quests.quests.filter((quest) => quest.hasAudio && (quest.type === 'AQ' || quest.type === 'LQ')).slice(0, 3)
        : [];
      for (const quest of featured) merged.push({ kind: 'quest', value: quest });
      const remainingQuests = quests.quests.filter(quest => !featured.includes(quest));
      for (let i = 0; i < Math.max(remainingQuests.length, settings.entries.length, voices.items.length); i++) {
        if (settings.entries[i]) merged.push({ kind: 'setting', value: settings.entries[i] });
        if (voices.items[i]) merged.push({ kind: 'voice', value: voices.items[i] });
        if (remainingQuests[i]) merged.push({ kind: 'quest', value: remainingQuests[i] });
      }
      const title = query.trim().toLowerCase();
      const exact: SearchResult[] = [];
      const rest: SearchResult[] = [];
      for (const item of merged) {
        const labels = item.kind === 'quest' ? item.value.title : item.kind === 'setting' ? item.value : null;
        const matches = labels && [labels.zh, labels.en].some(value => value.trim().toLowerCase() === title);
        (matches ? exact : rest).push(item);
      }
      const nextResults = nextPage === 1 ? [...exact, ...rest] : [...resultsRef.current, ...exact, ...rest];
      const nextCounts = { quests: quests.pagination.total, settings: settings.pagination.total + voices.total };
      const nextFacets = facetCounts ?? {};
      const nextHasMore = nextPage < Math.max(quests.pagination.totalPages, settings.pagination.totalPages, voices.totalPages);
      resultsRef.current = nextResults;
      sessionRef.current = { key: sessionKey, results: nextResults, counts: nextCounts, facets: nextFacets, page: nextPage, hasMore: nextHasMore, failed: false, scrollOffset: scrollOffset.current };
      setResults(nextResults);
      setCounts(nextCounts);
      setFacets(nextFacets);
      setPage(nextPage);
      setHasMore(nextHasMore);
    } catch (caught) {
      if (id === request.current.generation) {
        recordAppLog('warn', ['[game-search] load page', nextPage, caught]);
        setFailed(true);
        if (sessionRef.current?.key === sessionKey) sessionRef.current.failed = true;
      }
    } finally {
      if (id === request.current.generation) { setLoading(false); setLoadingMore(false); loadingRef.current = false; }
    }
  }, [accessThroughVersion, archiveAccess, audioOnly, favoritesAccess, filters, query, sessionKey, sessionRef]);
  useEffect(() => {
    const counter = request.current;
    // The owning game screen survives task and setting details. Restore its
    // current search, including loaded pages, without rerunning local queries.
    if (!initialSession) void load(1);
    return () => { counter.generation++; loadingRef.current = false; };
  }, [initialSession, load]);
  const loadMore = () => {
    if (userScrolled.current && hasMore && !loadingRef.current && !failed) void load(page + 1);
  };
  const activeFilterCount = filters.length + (audioOnly ? 1 : 0);

  return <>
  <FlatList
    keyboardShouldPersistTaps="handled"
    contentOffset={{ x: 0, y: initialScrollOffset }}
    onScrollBeginDrag={() => { userScrolled.current = true; }}
    onScroll={({ nativeEvent }) => {
      if (userScrolled.current) {
        scrollOffset.current = Math.max(0, nativeEvent.contentOffset.y);
        if (sessionRef.current?.key === sessionKey) sessionRef.current.scrollOffset = scrollOffset.current;
      }
      if (nativeEvent.contentSize.height - nativeEvent.layoutMeasurement.height - nativeEvent.contentOffset.y <= nativeEvent.layoutMeasurement.height * 0.35) loadMore();
    }}
    scrollEventThrottle={100}
    data={loading ? [] : results}
    keyExtractor={(item) => item.kind === 'voice' ? `voice:${item.value.voiceKind}:${item.value.characterId}:${item.value.lineId}` : `${item.kind}:${item.value.id}`}
    contentContainerStyle={styles.content}
    ListHeaderComponent={<>{header}<View style={styles.heading}>
      <View style={styles.headingCopy}>
        <Text style={styles.title}>{english ? (activeFilterCount ? 'Filtered results' : 'All results') : activeFilterCount ? '筛选结果' : '全部搜索结果'}</Text>
        {!failed || results.length > 0 ? <Text style={styles.count}>
          {loading ? (english ? 'Searching…' : '正在搜索本地内容…') : english
            ? `${counts.quests} quests · ${counts.settings} archive entries`
            : `${counts.quests + counts.settings} 项 · 任务 ${counts.quests} · 设定与语音 ${counts.settings}`}
        </Text> : null}
      </View>
      <TouchableOpacity accessibilityRole="button" accessibilityLabel={english ? 'Filter results' : '筛选搜索结果'} accessibilityState={{ selected: activeFilterCount > 0 }} onPress={() => { Keyboard.dismiss(); setFilterOpen(true); }} activeOpacity={0.82} style={[styles.filterButton, activeFilterCount > 0 && styles.filterButtonActive]}>
        <Feather name="sliders" size={17} color={activeFilterCount > 0 ? colors.primaryDark : colors.mutedForeground} />
        <Text style={[styles.filterButtonText, activeFilterCount > 0 && styles.filterButtonTextActive]}>{english ? 'Filter' : '筛选'}</Text>
        {activeFilterCount > 0 ? <View style={styles.filterBadge}><Text style={styles.filterBadgeText}>{activeFilterCount}</Text></View> : null}
      </TouchableOpacity>
    </View></>}
    renderItem={({ item }) => {
      const quest = item.kind === 'quest' ? item.value : null;
      const setting = item.kind === 'setting' ? item.value : null;
      const voice = item.kind === 'voice' ? item.value : null;
      const match = quest?.searchMatch ?? setting?.searchMatch ?? (voice ? { ...voice, field: 'content' } : null);
      const action = setting ? gameSettingAction(setting) : null;
      const title = quest ? quest.title.zh || quest.title.en : setting ? setting.zh : `${voice!.name.zh} · ${voice!.section}`;
      const englishTitle = quest ? quest.title.en : setting ? setting.en : voice!.name.en;
      const label = quest ? questTypeLabels[quest.type]?.[locale] ?? quest.type
        : setting ? gameSettingLabels[locale][setting.category]
        : voice!.voiceKind === 'battle' ? (english ? 'Battle voices' : '战斗语音') : (english ? 'Character voices' : '角色语音');
      return <TouchableOpacity accessibilityRole="button" accessibilityLabel={`${label}，${title}`} activeOpacity={0.82} onPress={() => quest ? onOpenQuest(quest) : setting ? onOpenSetting(setting) : onOpenVoice(voice!)} style={styles.card}>
        {setting && <ArchiveThumbnail id={setting.id} />}
        <View style={styles.cardCopy}>
        <View style={styles.top}><View style={styles.source}><Feather name={quest ? 'flag' : voice || action === 'voice' ? 'volume-2' : 'book-open'} size={13} color={colors.primaryDark} /><Text style={styles.sourceText}>{label}</Text></View>{quest ? <View style={styles.questMeta}>{quest.hasAudio ? <Text style={styles.audioBadge}>{english ? '♪ Voiced' : '♪ 有配音'}</Text> : null}<Text style={styles.version}>v{quest.version}</Text></View> : setting?.category === 'sceneTexts' ? <Text style={styles.version}>{setting.meta}</Text> : null}</View>
        <ContentSearchText text={title} query={query} style={styles.cardTitle} numberOfLines={2} />
        {englishTitle !== title ? <ContentSearchText text={englishTitle} query={query} style={styles.subtitle} numberOfLines={2} /> : null}
        {match && match.field !== 'title' && (match.en || match.zh) ? <View style={styles.match}><Text style={styles.matchLabel}>{match.field === 'content' || match.field === 'dialogue' ? (english ? 'Text match' : '正文命中') : (english ? 'Related' : '相关内容')}</Text>{match.en ? <ContentSearchText text={match.en} query={query} style={styles.snippet} numberOfLines={3} /> : null}{match.zh ? <ContentSearchText text={match.zh} query={query} style={styles.snippetZh} numberOfLines={3} /> : null}</View> : null}
        </View>
      </TouchableOpacity>;
    }}
    ListEmptyComponent={<View style={styles.empty}>
      {loading ? <ActivityIndicator color={colors.primary} /> : <Feather name="search" size={28} color={colors.mutedForeground} />}
      <Text style={styles.emptyText}>{loading ? (english ? 'Searching…' : '正在搜索任务与游戏设定…')
        : failed ? (english ? 'Search is temporarily unavailable.' : '搜索暂时不可用。')
        : query.trim() ? (english ? 'No matches. Try another search.' : '没有匹配的内容，试试另一段中文或英文。')
        : (english ? 'Search in English or Chinese.' : '输入中文或英文，搜索任务、游戏设定和语音。')}</Text>
      {failed ? <TouchableOpacity accessibilityRole="button" style={styles.retry} onPress={() => void load(1)}>
        <Text style={styles.action}>{english ? 'Search again' : '重新搜索'}</Text>
      </TouchableOpacity> : null}
    </View>}
    ListFooterComponent={results.length && failed ? <TouchableOpacity accessibilityRole="button" style={styles.retry} onPress={() => void load(page + 1)}>
      <Text style={styles.action}>{english ? 'Retry loading more results' : '重新加载更多结果'}</Text>
    </TouchableOpacity> : loadingMore ? <ActivityIndicator style={styles.loader} color={colors.primary} /> : null}
    onEndReached={loadMore}
    onEndReachedThreshold={0.35}
  />
  {filterOpen ? <Modal visible transparent animationType="slide" onRequestClose={() => setFilterOpen(false)}>
    <SearchResultFilterSheet
      insetsBottom={insets.bottom}
      facets={facets}
      filters={filters}
      audioOnly={audioOnly}
      onApply={(nextFilters, nextAudioOnly) => {
        if (nextAudioOnly !== audioOnly || nextFilters.length !== filters.length || nextFilters.some((key) => !filters.includes(key))) {
          onApplyFilters(nextFilters, nextAudioOnly);
        }
        setFilterOpen(false);
      }}
      onDismiss={() => setFilterOpen(false)}
    />
  </Modal> : null}
  </>;
}

function SearchResultFilterSheet({
  insetsBottom,
  facets,
  filters,
  audioOnly,
  onApply,
  onDismiss,
}: {
  insetsBottom: number;
  facets: Partial<Record<GameContentFilterKey, number>>;
  filters: GameContentFilterKey[];
  audioOnly: boolean;
  onApply: (filters: GameContentFilterKey[], audioOnly: boolean) => void;
  onDismiss: () => void;
}) {
  const styles = useThemeStyles(createStyles);
  const { colors } = useAppTheme();
  const { locale } = useAppPreferences();
  const english = locale === 'en';
  const [draftFilters, setDraftFilters] = useState<GameContentFilterKey[]>(filters);
  const [draftAudioOnly, setDraftAudioOnly] = useState(audioOnly);
  const questOptions: Array<{ key: GameContentFilterKey; label: string }> = [
    { key: 'quest:AQ', label: questTypeLabels.AQ[locale] },
    { key: 'quest:LQ', label: questTypeLabels.LQ[locale] },
    { key: 'quest:WQ', label: questTypeLabels.WQ[locale] },
    { key: 'quest:EQ', label: questTypeLabels.EQ[locale] },
    { key: 'quest:IQ', label: questTypeLabels.IQ[locale] },
    { key: 'quest:Unknown', label: questTypeLabels.Unknown[locale] },
  ];
  const settingOptions = (Object.entries(gameSettingLabels[locale]) as Array<[GameSettingCategoryCode, string]>).map(([category, label]) => ({
    key: `setting:${category}` as GameContentFilterKey,
    label,
  }));
  const voiceOptions: Array<{ key: GameContentFilterKey; label: string }> = [
    { key: 'voice:character', label: english ? 'Character voices' : '角色语音台词' },
    { key: 'voice:battle', label: english ? 'Battle voices' : '战斗语音台词' },
  ];
  const toggle = (key: GameContentFilterKey) => setDraftFilters((current) => current.includes(key)
    ? current.filter((item) => item !== key)
    : [...current, key]);
  const renderOptions = (options: Array<{ key: GameContentFilterKey; label: string }>) => <View style={styles.filterChipRow}>{options.map(({ key, label }) => {
    const active = draftFilters.includes(key);
    const count = facets[key] ?? 0;
    const unavailable = count === 0 && !active;
    return <TouchableOpacity key={key} accessibilityRole="button" accessibilityState={{ selected: active, disabled: unavailable }} disabled={unavailable} onPress={() => toggle(key)} style={[styles.filterChip, active && styles.filterChipActive, unavailable && styles.filterChipDisabled]}>
      <Text style={[styles.filterChipText, active && styles.filterChipTextActive]}>{label} · {count}</Text>
    </TouchableOpacity>;
  })}</View>;

  return <View style={styles.modalBackdrop}>
    <TouchableOpacity accessibilityLabel={english ? 'Close filters' : '关闭筛选'} style={StyleSheet.absoluteFill} onPress={onDismiss} />
    <View style={[styles.filterSheet, { paddingBottom: Math.max(insetsBottom, spacing.lg) }]}>
      <View style={styles.sheetHandle} />
      <View style={styles.sheetHeader}>
        <View style={styles.sheetTitleCopy}><Text style={styles.sheetTitle}>{english ? 'Filter results' : '筛选搜索结果'}</Text><Text style={styles.sheetSubtitle}>{english ? 'Voiced Archon and Story Quests appear first.' : '默认优先显示有配音的主线与传说任务'}</Text></View>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel={english ? 'Close filters' : '关闭筛选'} onPress={onDismiss} style={styles.closeButton}><ReaderControlIcon kind="close" size={18} color={colors.mutedForeground} /></TouchableOpacity>
      </View>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.filterScrollContent}>
        <Text style={styles.filterSectionTitle}>{english ? 'Quest type' : '任务类型'}</Text>
        {renderOptions(questOptions)}
        <Text style={styles.filterSectionTitle}>{english ? 'Game archive' : '游戏设定'}</Text>
        {renderOptions(settingOptions)}
        <Text style={styles.filterSectionTitle}>{english ? 'Voice lines' : '语音内容'}</Text>
        {renderOptions(voiceOptions)}
        <TouchableOpacity accessibilityRole="button" accessibilityState={{ selected: draftAudioOnly }} onPress={() => setDraftAudioOnly((current) => !current)} style={[styles.audioOnlyOption, draftAudioOnly && styles.audioOnlyOptionActive]}>
          <View style={styles.audioOnlyCopy}><Text style={[styles.audioOnlyTitle, draftAudioOnly && styles.audioOnlyTitleActive]}>{english ? 'Only voiced quests' : '任务仅显示有配音内容'}</Text><Text style={styles.audioOnlySubtitle}>{english ? 'This filter applies to quests only.' : '只筛选任务；设定与语音分类不受影响'}</Text></View>
          <View style={[styles.audioOnlyCheck, draftAudioOnly && styles.audioOnlyCheckActive]}>{draftAudioOnly ? <Text style={styles.audioOnlyCheckText}>✓</Text> : null}</View>
        </TouchableOpacity>
      </ScrollView>
      <View style={styles.filterActions}>
        <TouchableOpacity accessibilityRole="button" onPress={() => { setDraftFilters([]); setDraftAudioOnly(false); }} style={styles.filterClearButton}><Text style={styles.filterClearText}>{english ? 'Clear' : '清除'}</Text></TouchableOpacity>
        <TouchableOpacity accessibilityRole="button" onPress={() => onApply(draftFilters, draftAudioOnly)} style={styles.filterApplyButton}><Text style={styles.filterApplyText}>{english ? 'Apply' : '应用筛选'}</Text></TouchableOpacity>
      </View>
    </View>
  </View>;
}

const createStyles = (colors: ThemePalette) => StyleSheet.create({
  content: { padding: spacing.md, paddingBottom: spacing.xl, gap: spacing.md },
  heading: { marginTop: spacing.lg, marginBottom: spacing.xs, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md },
  headingCopy: { flex: 1, minWidth: 0, gap: 5 },
  title: { color: colors.foreground, fontSize: typography.sizes.lg, fontWeight: '700' },
  count: { color: colors.mutedForeground, fontSize: typography.sizes.xs },
  filterButton: { minHeight: 38, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingHorizontal: spacing.md, borderRadius: borderRadius.full, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  filterButtonActive: { backgroundColor: colors.primarySoft, borderColor: colors.primary },
  filterButtonText: { color: colors.mutedForeground, fontSize: typography.sizes.xs, fontWeight: '600' },
  filterButtonTextActive: { color: colors.primaryDark },
  filterBadge: { minWidth: 17, height: 17, paddingHorizontal: 4, alignItems: 'center', justifyContent: 'center', borderRadius: borderRadius.full, backgroundColor: colors.primary },
  filterBadgeText: { color: '#fff', fontSize: 9, fontWeight: '700' },
  cardCopy: { flex: 1, minWidth: 0, gap: spacing.sm },
  card: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, borderRadius: surfaceRadius.card, padding: spacing.lg },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  questMeta: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  audioBadge: { color: colors.primaryDark, fontSize: 10, fontWeight: '700' },
  source: { flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: borderRadius.full, paddingHorizontal: 9, paddingVertical: 5, backgroundColor: colors.primarySoft },
  sourceText: { color: colors.primaryDark, fontSize: 11, fontWeight: '600' },
  version: { color: colors.mutedForeground, fontSize: 11 },
  cardTitle: { color: colors.foreground, fontSize: typography.sizes.lg, fontWeight: '700', lineHeight: 26 },
  subtitle: { color: colors.mutedForeground, fontSize: typography.sizes.sm, lineHeight: 20 },
  match: { marginTop: 3, padding: spacing.md, borderRadius: borderRadius.md, backgroundColor: colors.muted, gap: 5 },
  matchLabel: { color: colors.primaryDark, fontSize: 10, fontWeight: '600' },
  snippet: { color: colors.foreground, fontSize: typography.sizes.sm, lineHeight: 22 },
  snippetZh: { color: colors.mutedForeground, fontSize: typography.sizes.sm, lineHeight: 21 },
  action: { color: colors.primaryDark, fontSize: typography.sizes.xs, fontWeight: '600' },
  retry: { minHeight: 44, paddingHorizontal: spacing.md, alignItems: 'center', justifyContent: 'center' },
  empty: { minHeight: 180, alignItems: 'center', justifyContent: 'center', gap: spacing.md, padding: spacing.lg },
  emptyText: { color: colors.mutedForeground, lineHeight: 22, textAlign: 'center' },
  loader: { padding: spacing.lg },
  modalBackdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(12, 15, 22, 0.42)' },
  filterSheet: { maxHeight: '88%', paddingHorizontal: spacing.lg, paddingTop: spacing.sm, backgroundColor: colors.surface, borderTopLeftRadius: surfaceRadius.card, borderTopRightRadius: surfaceRadius.card, borderWidth: 1, borderColor: colors.border },
  sheetHandle: { width: 38, height: 4, alignSelf: 'center', marginBottom: spacing.md, borderRadius: borderRadius.full, backgroundColor: colors.border },
  sheetHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md, paddingBottom: spacing.md, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  sheetTitleCopy: { flex: 1, gap: 4 },
  sheetTitle: { color: colors.foreground, fontSize: typography.sizes.lg, fontWeight: '700' },
  sheetSubtitle: { color: colors.mutedForeground, fontSize: typography.sizes.xs, lineHeight: 18 },
  closeButton: { width: 34, height: 34, alignItems: 'center', justifyContent: 'center', borderRadius: borderRadius.full, backgroundColor: colors.muted },
  filterScrollContent: { paddingTop: spacing.md, paddingBottom: spacing.md, gap: spacing.sm },
  filterSectionTitle: { marginTop: spacing.sm, marginBottom: 2, color: colors.foreground, fontSize: typography.sizes.sm, fontWeight: '700' },
  filterChipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  filterChip: { minHeight: 34, justifyContent: 'center', paddingHorizontal: spacing.md, paddingVertical: 7, borderRadius: borderRadius.full, backgroundColor: colors.muted, borderWidth: 1, borderColor: colors.border },
  filterChipActive: { backgroundColor: colors.primarySoft, borderColor: colors.primary },
  filterChipDisabled: { opacity: 0.5 },
  filterChipText: { color: colors.mutedForeground, fontSize: typography.sizes.xs, fontWeight: '600' },
  filterChipTextActive: { color: colors.primaryDark },
  audioOnlyOption: { minHeight: 60, marginTop: spacing.sm, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md, borderRadius: borderRadius.lg, backgroundColor: colors.muted, borderWidth: 1, borderColor: colors.border },
  audioOnlyOptionActive: { backgroundColor: colors.primarySoft, borderColor: colors.primary },
  audioOnlyCopy: { flex: 1, gap: 3 },
  audioOnlyTitle: { color: colors.foreground, fontSize: typography.sizes.sm, fontWeight: '600' },
  audioOnlyTitleActive: { color: colors.primaryDark },
  audioOnlySubtitle: { color: colors.mutedForeground, fontSize: typography.sizes.xs, lineHeight: 17 },
  audioOnlyCheck: { width: 22, height: 22, alignItems: 'center', justifyContent: 'center', borderRadius: borderRadius.sm, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  audioOnlyCheckActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  audioOnlyCheckText: { color: '#fff', fontSize: 13, fontWeight: '700' },
  filterActions: { flexDirection: 'row', gap: spacing.md, paddingTop: spacing.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  filterClearButton: { minHeight: 46, minWidth: 88, alignItems: 'center', justifyContent: 'center', borderRadius: borderRadius.lg, backgroundColor: colors.muted },
  filterClearText: { color: colors.mutedForeground, fontSize: typography.sizes.sm, fontWeight: '600' },
  filterApplyButton: { flex: 1, minHeight: 46, alignItems: 'center', justifyContent: 'center', borderRadius: borderRadius.lg, backgroundColor: colors.primary },
  filterApplyText: { color: '#fff', fontSize: typography.sizes.sm, fontWeight: '700' },
});
