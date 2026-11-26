import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import { ActivityIndicator, FlatList, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import { searchGameContent } from '../lib/game-content-search-results';
import { GAME_SETTING_LABELS } from '../lib/game-content-search';
import { gameSettingAction } from '../lib/game-settings-navigation';
import type { GameSettingEntry, GameVoiceSearchMatch, QuestSummary } from '../types/genshin';
import { ContentSearchText } from './ContentSearchText';
import { useAppTheme, useThemeStyles } from './AppThemeProvider';
import { borderRadius, spacing, surfaceRadius, typography, type ThemePalette } from '../theme';


type SearchResult = { kind: 'quest'; value: QuestSummary } | { kind: 'setting'; value: GameSettingEntry } | { kind: 'voice'; value: GameVoiceSearchMatch };
export type GameContentSearchSession = {
  key: string;
  results: SearchResult[];
  counts: { quests: number; settings: number };
  page: number;
  hasMore: boolean;
  error: string | null;
  scrollOffset: number;
};
const questTypes: Record<string, string> = { AQ: '主线任务', LQ: '传说任务', WQ: '世界任务', EQ: '活动任务', IQ: '委托任务', Unknown: '其他任务' };

type SearchProps = {
  header: React.ReactElement; query: string;
  onOpenQuest: (quest: QuestSummary) => void;
  onOpenSetting: (entry: GameSettingEntry) => void;
  onOpenVoice: (match: GameVoiceSearchMatch) => void;
  archiveAccess: boolean; favoritesAccess: boolean; accessThroughVersion: string;
  sessionRef: MutableRefObject<GameContentSearchSession | null>;
};

function searchSessionKey({ query, archiveAccess, favoritesAccess, accessThroughVersion }: SearchProps) {
  return JSON.stringify([query, archiveAccess, favoritesAccess, accessThroughVersion]);
}

export function GameContentSearchResults(props: SearchProps) {
  return <SearchResultsList key={searchSessionKey(props)} {...props} />;
}

function SearchResultsList({ header, query, onOpenQuest, onOpenSetting, onOpenVoice, archiveAccess, favoritesAccess, accessThroughVersion, sessionRef }: SearchProps) {
  const styles = useThemeStyles(createStyles);
  const { colors } = useAppTheme();
  const sessionKey = JSON.stringify([query, archiveAccess, favoritesAccess, accessThroughVersion]);
  const initialSession = useRef(sessionRef.current?.key === sessionKey ? sessionRef.current : null).current;
  const [results, setResults] = useState<SearchResult[]>(initialSession?.results ?? []);
  const [counts, setCounts] = useState(initialSession?.counts ?? { quests: 0, settings: 0 });
  const [page, setPage] = useState(initialSession?.page ?? 0);
  const [hasMore, setHasMore] = useState(initialSession?.hasMore ?? false);
  const [loading, setLoading] = useState(!initialSession);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(initialSession?.error ?? null);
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
      setPage(0);
      setHasMore(false);
      setError(null);
      loadingRef.current = false;
      sessionRef.current = null;
      return;
    }
    if (nextPage === 1) { setLoading(true); setResults([]); setCounts({ quests: 0, settings: 0 }); }
    else setLoadingMore(true);
    setError(null);
    try {
      const { quests, settings, voices } = await searchGameContent({
        query,
        page: nextPage,
        pageSize: 15,
        archiveAccess,
        favoritesAccess,
        accessThroughVersion,
      });
      if (id !== request.current.generation) return;
      const merged: SearchResult[] = [];
      // Alternate sources so neither catalog buries the other below a long list.
      for (let i = 0; i < Math.max(quests.quests.length, settings.entries.length, voices.items.length); i++) {
        if (quests.quests[i]) merged.push({ kind: 'quest', value: quests.quests[i] });
        if (settings.entries[i]) merged.push({ kind: 'setting', value: settings.entries[i] });
        if (voices.items[i]) merged.push({ kind: 'voice', value: voices.items[i] });
      }
      const nextResults = nextPage === 1 ? merged : [...resultsRef.current, ...merged];
      const nextCounts = { quests: quests.pagination.total, settings: settings.pagination.total + voices.total };
      const nextHasMore = nextPage < Math.max(quests.pagination.totalPages, settings.pagination.totalPages, voices.totalPages);
      resultsRef.current = nextResults;
      sessionRef.current = { key: sessionKey, results: nextResults, counts: nextCounts, page: nextPage, hasMore: nextHasMore, error: null, scrollOffset: scrollOffset.current };
      setResults(nextResults);
      setCounts(nextCounts);
      setPage(nextPage);
      setHasMore(nextHasMore);
    } catch (caught) {
      if (id === request.current.generation) {
        const message = caught instanceof Error ? caught.message : '本地搜索失败，请重试。';
        setError(message);
        if (sessionRef.current?.key === sessionKey) sessionRef.current.error = message;
      }
    } finally {
      if (id === request.current.generation) { setLoading(false); setLoadingMore(false); loadingRef.current = false; }
    }
  }, [accessThroughVersion, archiveAccess, favoritesAccess, query, sessionKey, sessionRef]);
  useEffect(() => {
    const counter = request.current;
    // The owning game screen survives task and setting details. Restore its
    // current search, including loaded pages, without rerunning local queries.
    if (!initialSession) void load(1);
    return () => { counter.generation++; loadingRef.current = false; };
  }, [initialSession, load]);
  const loadMore = () => {
    if (userScrolled.current && hasMore && !loadingRef.current && !error) void load(page + 1);
  };

  return <FlatList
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
    ListHeaderComponent={<>{header}<View style={styles.heading}><Text style={styles.title}>全部搜索结果</Text><Text style={styles.count}>{loading ? '正在搜索本地内容…' : `${counts.quests + counts.settings} 项 · 任务 ${counts.quests} · 设定 ${counts.settings}`}</Text></View></>}
    renderItem={({ item }) => {
      const quest = item.kind === 'quest' ? item.value : null;
      const setting = item.kind === 'setting' ? item.value : null;
      const voice = item.kind === 'voice' ? item.value : null;
      const match = quest?.searchMatch ?? setting?.searchMatch ?? (voice ? { ...voice, field: 'content' } : null);
      const action = setting ? gameSettingAction(setting) : null;
      const title = quest ? quest.title.zh || quest.title.en : setting ? setting.zh : `${voice!.name.zh} · ${voice!.section}`;
      const englishTitle = quest ? quest.title.en : setting ? setting.en : voice!.name.en;
      const label = quest ? `任务 · ${questTypes[quest.type] ?? quest.type}` : `游戏设定 · ${setting ? GAME_SETTING_LABELS[setting.category] : voice!.voiceKind === 'battle' ? '战斗语音' : '角色语音'}`;
      return <TouchableOpacity accessibilityRole="button" accessibilityLabel={`${label}，${title}`} activeOpacity={0.82} onPress={() => quest ? onOpenQuest(quest) : setting ? onOpenSetting(setting) : onOpenVoice(voice!)} style={styles.card}>
        <View style={styles.cardCopy}>
        <View style={styles.top}><View style={styles.source}><Feather name={quest ? 'flag' : voice || action === 'voice' ? 'volume-2' : 'book-open'} size={13} color={colors.primaryDark} /><Text style={styles.sourceText}>{label}</Text></View>{quest ? <Text style={styles.version}>v{quest.version}</Text> : setting?.category === 'sceneTexts' ? <Text style={styles.version}>{setting.meta}</Text> : null}</View>
        <ContentSearchText text={title} query={query} style={styles.cardTitle} numberOfLines={2} />
        {englishTitle !== title ? <ContentSearchText text={englishTitle} query={query} style={styles.subtitle} numberOfLines={2} /> : null}
        {match && match.field !== 'title' && (match.en || match.zh) ? <View style={styles.match}><Text style={styles.matchLabel}>{match.field === 'content' || match.field === 'dialogue' ? '正文命中' : '相关内容'}</Text>{match.en ? <ContentSearchText text={match.en} query={query} style={styles.snippet} numberOfLines={3} /> : null}{match.zh ? <ContentSearchText text={match.zh} query={query} style={styles.snippetZh} numberOfLines={3} /> : null}</View> : null}
        </View>
      </TouchableOpacity>;
    }}
    ListEmptyComponent={<View style={styles.empty}>{loading ? <ActivityIndicator color={colors.primary} /> : <Feather name={error ? 'alert-circle' : 'search'} size={28} color={colors.mutedForeground} />}<Text style={styles.emptyText}>{loading ? '正在搜索任务与游戏设定…' : error || (query.trim() ? '没有匹配的内容，试试另一段中文或英文。' : '输入中文或英文，搜索任务、游戏设定和语音。')}</Text>{error ? <TouchableOpacity onPress={() => void load(1)}><Text style={styles.action}>重新搜索</Text></TouchableOpacity> : null}</View>}
    ListFooterComponent={results.length && error ? <TouchableOpacity style={styles.empty} onPress={() => void load(page + 1)}><Text style={styles.emptyText}>{error}</Text><Text style={styles.action}>重试加载</Text></TouchableOpacity> : loadingMore ? <ActivityIndicator style={styles.loader} color={colors.primary} /> : null}
    onEndReached={loadMore}
    onEndReachedThreshold={0.35}
  />;
}

const createStyles = (colors: ThemePalette) => StyleSheet.create({
  content: { padding: spacing.md, paddingBottom: spacing.xl, gap: spacing.md },
  heading: { marginTop: spacing.lg, marginBottom: spacing.xs, gap: 5 },
  title: { color: colors.foreground, fontSize: typography.sizes.lg, fontWeight: '700' },
  count: { color: colors.mutedForeground, fontSize: typography.sizes.xs },
  cardCopy: { minWidth: 0, gap: spacing.sm },
  card: { borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, borderRadius: surfaceRadius.card, padding: spacing.lg },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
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
  empty: { minHeight: 180, alignItems: 'center', justifyContent: 'center', gap: spacing.md, padding: spacing.lg },
  emptyText: { color: colors.mutedForeground, lineHeight: 22, textAlign: 'center' },
  loader: { padding: spacing.lg },
});
