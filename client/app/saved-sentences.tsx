import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, RefreshControl, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useFocusEffect, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { fetchSavedSentences, fetchStudyPreferences, getStoredUser, updateSavedSentence } from '../lib/api';
import type { SavedSentenceListResponse, SavedSentenceRef } from '../../shared/saved-sentences';
import { savedSentenceSourceKey } from '../../shared/saved-sentences';
import { DEFAULT_APP_LOCALE, type AppLocale } from '../../shared/preferences';
import { SavedSentenceCard } from '../components/SavedSentenceCard';
import { FavoriteIcon } from '../components/FavoriteIcon';
import { useSafeBack } from '../hooks/useSafeBack';
import { localListMaintainPosition, localListViewabilityConfig, useLocalListPosition } from '../hooks/useLocalListPosition';
import type { LocalListPosition } from '../lib/local-list-position';
import { useSavedSentences } from '../hooks/useSavedSentences';
import { savedSentenceState } from '../lib/saved-sentence-sync';
import { isStudyPreferencesCacheFresh, readStudyPreferencesCache, writeStudyPreferencesCache } from '../lib/study-preferences-cache';
import { useAppTheme, useThemeStyles } from '../components/AppThemeProvider';
import { borderRadius, shadows, spacing, typography, type ThemePalette } from '../theme';
import { DEFAULT_VOICE_LANGUAGE, getVoiceLanguagePreference, subscribeVoiceLanguage, type VoiceLanguagePreference } from '../lib/voice-preferences';

const PAGE_SIZE = 80;

function savedSentencePositionKey(item: SavedSentenceRef) {
  return savedSentenceSourceKey(item.source);
}

export default function SavedSentencesScreen() {
  const styles = useThemeStyles(createStyles);
  const { colors } = useAppTheme();
  const router = useRouter();
  const goBack = useSafeBack(undefined, '/settings');
  const insets = useSafeAreaInsets();
  useSavedSentences();
  const requestId = useRef(0);
  const loadedMutation = useRef<number | null>(null);
  const [locale, setLocale] = useState<AppLocale>(DEFAULT_APP_LOCALE);
  const [voiceLanguage, setVoiceLanguage] = useState<VoiceLanguagePreference>(DEFAULT_VOICE_LANGUAGE);
  const [favoritesAccess, setFavoritesAccess] = useState<boolean | null>(null);
  const [response, setResponse] = useState<SavedSentenceListResponse | null>(null);
  const [sentences, setSentences] = useState<SavedSentenceRef[]>([]);
  const listPosition = useLocalListPosition('saved-sentences', true, sentences, savedSentencePositionKey, PAGE_SIZE);
  const readListPosition = listPosition.readPosition;
  const restoreListPosition = listPosition.restorePosition;
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const applyPreferences = (preferences: Awaited<ReturnType<typeof fetchStudyPreferences>>) => {
      setLocale(preferences.locale);
      setFavoritesAccess(preferences.capabilities.favorites);
    };
    void (async () => {
      const storedUser = await getStoredUser();
      const cached = storedUser ? await readStudyPreferencesCache(storedUser.id) : null;
      if (!active) return;
      if (cached) applyPreferences(cached.value);
      if (cached && isStudyPreferencesCacheFresh(cached.cachedAt)) return;
      const preferences = await fetchStudyPreferences();
      if (!active) return;
      applyPreferences(preferences);
      if (storedUser) await writeStudyPreferencesCache(storedUser.id, preferences);
    })().catch((caught: unknown) => {
      if (!active) return;
      setFavoritesAccess(false);
      setError(caught instanceof Error ? caught.message : '无法读取收藏权限');
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    const unsubscribe = subscribeVoiceLanguage(setVoiceLanguage);
    void getVoiceLanguagePreference().then((language) => {
      if (active) setVoiceLanguage(language);
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const load = useCallback(async (page = 1, refresh = false) => {
    if (favoritesAccess !== true) return;
    const currentRequest = ++requestId.current;
    const mutation = savedSentenceState.getSnapshot().mutationRevision;
    if (refresh) setRefreshing(true);
    else if (page > 1) setLoadingMore(true);
    else setLoading(true);
    let savedPosition: LocalListPosition | null = null;
    try {
      let pageToLoad = page;
      if (page === 1) {
        savedPosition = await readListPosition();
        pageToLoad = savedPosition ? savedPosition.page + 1 : 1;
      }
      const result = await fetchSavedSentences({
        page: pageToLoad,
        pageSize: PAGE_SIZE,
        forceRefresh: refresh,
        includePreviousPages: page === 1,
        anchorKey: savedPosition?.itemKey,
      });
      if (currentRequest !== requestId.current) return;
      loadedMutation.current = mutation;
      setResponse(result);
      setSentences((current) => page === 1 ? result.sentences : [...current, ...result.sentences]);
      if (page === 1) restoreListPosition(savedPosition);
      setError(null);
    } catch (caught) {
      if (currentRequest !== requestId.current) return;
      setError(caught instanceof Error ? caught.message : (locale === 'zh' ? '收藏句子加载失败' : 'Could not load saved sentences'));
      if (page === 1) {
        setSentences(Object.values(savedSentenceState.getSnapshot().sentences).sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
        restoreListPosition(savedPosition);
      }
    } finally {
      if (currentRequest === requestId.current) {
        setLoading(false);
        setLoadingMore(false);
        setRefreshing(false);
      }
    }
  }, [favoritesAccess, readListPosition, restoreListPosition, locale]);

  useEffect(() => { void load(); }, [load]);
  useFocusEffect(useCallback(() => {
    if (loadedMutation.current !== null && loadedMutation.current < savedSentenceState.getSnapshot().mutationRevision) void load();
  }, [load]));

  const removeSentence = useCallback(async (item: SavedSentenceRef) => {
    const key = savedSentenceSourceKey(item.source);
    if (removing) return;
    setRemoving(key);
    setError(null);
    try {
      await updateSavedSentence('remove', item.source);
      setSentences((current) => current.filter((sentence) => savedSentenceSourceKey(sentence.source) !== key));
      setResponse((current) => current ? { ...current, total: Math.max(0, current.total - 1) } : current);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : (locale === 'zh' ? '取消收藏失败，请重试' : 'Could not remove saved sentence'));
    } finally {
      setRemoving(null);
    }
  }, [locale, removing]);

  const total = response?.total ?? (error ? sentences.length : 0);

  return (
    <View style={[styles.screen, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
      <View style={styles.header}>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel={locale === 'zh' ? '返回' : 'Go back'} onPress={goBack} style={styles.backButton}>
          <Ionicons name="chevron-back" size={22} color={colors.foreground} />
        </TouchableOpacity>
        <View style={styles.headerCopy}>
          <Text style={styles.title}>{locale === 'zh' ? '收藏句子' : 'Saved sentences'}</Text>
          <Text style={styles.subtitle}>{total} {locale === 'zh' ? '条收藏' : 'saved passages'}</Text>
        </View>
      </View>

      {(error || listPosition.positionError) && sentences.length > 0 ? <Text style={styles.errorBanner}>{error || listPosition.positionError}</Text> : null}

      {favoritesAccess === null ? <View style={styles.center}><ActivityIndicator color={colors.primary} /></View>
        : favoritesAccess === false ? <View style={styles.accessState}>
          <Text style={styles.accessText}>{error || (locale === 'zh' ? '当前账号无法访问收藏内容' : 'Favorites are unavailable for this account.')}</Text>
          <TouchableOpacity onPress={goBack} style={styles.actionButton}><Text style={styles.actionButtonText}>{locale === 'zh' ? '返回' : 'Go back'}</Text></TouchableOpacity>
        </View>
        : loading ? <View style={styles.center}><ActivityIndicator color={colors.primary} /></View>
        : <FlatList
          key={listPosition.listKey}
          ref={listPosition.listRef}
          data={listPosition.items}
          keyExtractor={savedSentencePositionKey}
          CellRendererComponent={listPosition.CellRendererComponent}
          maintainVisibleContentPosition={localListMaintainPosition}
          onLayout={listPosition.onLayout}
          onContentSizeChange={listPosition.onContentSizeChange}
          onViewableItemsChanged={listPosition.onViewableItemsChanged}
          viewabilityConfig={localListViewabilityConfig}
          onScroll={listPosition.onScroll}
          onScrollBeginDrag={listPosition.onScrollBeginDrag}
          onTouchStart={listPosition.onTouchStart}
          onTouchEnd={listPosition.onTouchEnd}
          onScrollEndDrag={listPosition.onScrollStop}
          onMomentumScrollBegin={listPosition.onMomentumScrollBegin}
          onMomentumScrollEnd={listPosition.onScrollStop}
          scrollEventThrottle={32}
          contentContainerStyle={styles.list}
          refreshControl={<RefreshControl enabled={!listPosition.hasEarlierItems} refreshing={refreshing} onRefresh={() => { if (!listPosition.hasEarlierItems) void load(1, true); }} tintColor={colors.primary} />}
          onEndReached={() => {
            const page = response?.pagination.page ?? 1;
            if (!loadingMore && page < (response?.pagination.totalPages ?? 1)) void load(page + 1);
          }}
          onEndReachedThreshold={0.35}
          renderItem={({ item }) => <SavedSentenceCard
            item={item}
            locale={locale}
            voiceLanguage={voiceLanguage}
            removing={removing === savedSentenceSourceKey(item.source)}
            onRemove={() => void removeSentence(item)}
          />}
          ListFooterComponent={loadingMore ? <ActivityIndicator style={styles.footer} color={colors.primary} /> : null}
          ListEmptyComponent={<View style={styles.emptyState}>
            <View style={styles.emptyIcon}><FavoriteIcon selected={false} size={27} diameter={64} /></View>
            <Text style={styles.emptyTitle}>{locale === 'zh' ? '还没有收藏句子' : 'No saved sentences yet'}</Text>
            <Text style={styles.emptyText}>{error || listPosition.positionError || (locale === 'zh' ? '在对白、语音或图书等正文的选词面板中收藏句子或片段，它们就会保存在这里。' : 'Save a dialogue, voice line or reading passage and it will appear here.')}</Text>
            {!(error || listPosition.positionError) ? <TouchableOpacity onPress={() => router.push('/quests')} style={styles.actionButton}>
              <Text style={styles.actionButtonText}>{locale === 'zh' ? '去浏览任务' : 'Browse quests'}</Text>
              <Ionicons name="arrow-forward" size={16} color={colors.primaryForeground} />
            </TouchableOpacity> : <TouchableOpacity onPress={() => void load(1, true)} style={styles.retryButton}>
              <Text style={styles.retryText}>{locale === 'zh' ? '重试' : 'Retry'}</Text>
            </TouchableOpacity>}
          </View>}
        />}
    </View>
  );
}

const createStyles = (colors: ThemePalette) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.md, paddingVertical: spacing.md },
  backButton: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center', borderRadius: borderRadius.full, backgroundColor: colors.surface, ...shadows.sm },
  headerCopy: { flex: 1, marginLeft: spacing.md },
  title: { color: colors.foreground, fontSize: typography.sizes.xl, fontWeight: typography.weights.bold },
  subtitle: { marginTop: 3, color: colors.mutedForeground, fontSize: typography.sizes.sm },
  errorBanner: { marginHorizontal: spacing.md, marginBottom: spacing.sm, padding: spacing.sm, borderRadius: borderRadius.md, backgroundColor: colors.errorLight, color: colors.error, fontSize: typography.sizes.xs },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  list: { flexGrow: 1, padding: spacing.md, paddingBottom: spacing['2xl'], gap: spacing.sm },
  footer: { paddingVertical: spacing.md },
  emptyState: { flexGrow: 1, minHeight: 360, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing['2xl'], paddingVertical: spacing['3xl'] },
  emptyIcon: { width: 64, height: 64, alignItems: 'center', justifyContent: 'center', marginBottom: spacing.lg },
  emptyTitle: { color: colors.foreground, fontSize: typography.sizes.lg, fontWeight: typography.weights.semibold, textAlign: 'center' },
  emptyText: { marginTop: spacing.sm, color: colors.mutedForeground, fontSize: typography.sizes.sm, lineHeight: 22, textAlign: 'center' },
  actionButton: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.sm, marginTop: spacing.lg, minHeight: 44, paddingHorizontal: spacing.lg, borderRadius: borderRadius.full, backgroundColor: colors.primary },
  actionButtonText: { color: colors.primaryForeground, fontSize: typography.sizes.sm, fontWeight: typography.weights.semibold },
  retryButton: { marginTop: spacing.lg, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm, borderRadius: borderRadius.full, backgroundColor: colors.primarySoft },
  retryText: { color: colors.primary, fontSize: typography.sizes.sm, fontWeight: typography.weights.semibold },
  accessState: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xl },
  accessText: { color: colors.mutedForeground, fontSize: typography.sizes.sm, textAlign: 'center' },
});
