import { actionFailure } from '../lib/action-message';
import { ArchiveThumbnail } from './ArchiveThumbnail';
import { useAppPreferences } from '../lib/app-preferences';
import type { VoiceLanguagePreference } from '../lib/voice-preferences';
import { ReaderControlIcon } from './ReaderControlIcon';
import { useThemeStyles, useAppTheme } from './AppThemeProvider';
import { ArchiveDirectory, ArchiveLinks } from './ArchiveDirectory';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MutableRefObject } from 'react';
import {
  ActivityIndicator,
  FlatList,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { searchLocalGameSettings } from '../lib/quest-content-store';
import { CHARACTER_WITHOUT_VOICE_PROFILE_IDS, gameSettingAction, gameSettingsParentView, isGameSettingReaderCategory, type GameSettingsView } from '../lib/game-settings-navigation';
import { GameContentSearchField } from './GameContentSearchField';
import type { ReaderLanguageMode } from '../lib/reader-language';
import { CharacterVoicePanel } from './CharacterVoicePanel';
import { BattleVoiceRoster } from './BattleVoiceRoster';
import { GameSettingTextReaderPanel } from './GameSettingTextReaderPanel';
import { useBattleVoiceCatalog } from '../hooks/useBattleVoiceCatalog';
import { GameSettingNameReader } from './GameSettingNameReader';
import type {
  GameSettingCategory,
  GameSettingCategoryCode,
  GameSettingEntry,
  GameVoiceSearchMatch,
} from '../types/genshin';
import { borderRadius, layoutSpacing, spacing, surfaceRadius, typography, type ThemePalette } from '../theme';


function categoryCountUnit(code: GameSettingCategoryCode) {
  if (code === 'characters') return '位角色';
  if (code === 'books') return '册';
  if (code === 'documents') return '份';
  if (code === 'sceneTexts') return '组';
  return '项';
}

function primaryCategoryLabel(category: GameSettingCategory, japaneseEnabled: boolean) {
  if (category.code === 'characters') return japaneseEnabled ? 'キャラクターボイス' : 'Character Voices';
  return japaneseEnabled ? category.labelJa || category.labelZh : category.labelEn;
}

function secondaryCategoryLabel(category: GameSettingCategory) {
  return category.code === 'characters' ? '角色语音' : category.labelZh;
}
export function GameSettingsPanel({ header, category, setCategory, query, setQuery, language, onLanguageChange, renderSearchResults, hideSearchField = false, onCatalogVisibilityChange, languageReady, foreignVoiceLanguage, backHandlerRef, onBack, onCharacterBack, returnToSource = false, initialCharacterId, initialVoiceKind = 'character', initialVoiceIndex, initialVoiceLineId, initialWord }: {
  header: React.ReactElement;
  category: GameSettingCategoryCode | null;
  setCategory: (category: GameSettingCategoryCode | null) => void;
  query: string;
  setQuery: (query: string) => void;
  language: ReaderLanguageMode;
  onLanguageChange: (language: ReaderLanguageMode) => void;
  renderSearchResults?: (header: React.ReactElement, onOpenEntry: (entry: GameSettingEntry) => void, onOpenVoice: (match: GameVoiceSearchMatch) => void) => React.ReactNode;
  hideSearchField?: boolean;
  onCatalogVisibilityChange?: (visible: boolean) => void;
  languageReady: boolean;
  foreignVoiceLanguage: VoiceLanguagePreference;
  backHandlerRef: MutableRefObject<(() => boolean) | null>;
  onBack: () => boolean;
  onCharacterBack?: () => void;
  returnToSource?: boolean;
  initialCharacterId?: string;
  initialVoiceKind?: 'character' | 'battle';
  initialVoiceIndex?: number;
  initialVoiceLineId?: string;
  initialWord?: string;
}) {
  const styles = useThemeStyles(createStyles);
  const { colors } = useAppTheme();
  const english = useAppPreferences().locale === 'en';

  const requestId = useRef(0);
  const [archiveSection, setArchiveSection] = useState('');
  const [categories, setCategories] = useState<GameSettingCategory[]>([]);
  const [entries, setEntries] = useState<GameSettingEntry[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<GameSettingsView>(() => initialCharacterId
    ? { kind: 'voice', characterId: initialCharacterId, voiceKind: initialVoiceKind }
    : { kind: 'catalog' });
  useLayoutEffect(() => onCatalogVisibilityChange?.(view.kind === 'catalog'), [onCatalogVisibilityChange, view.kind]);
  const japaneseEnabled = foreignVoiceLanguage === 'ja-JP';
  const displayLanguage = language === 'ko' || (language === 'ja' && !japaneseEnabled) ? 'en' : language;
  const { catalog: battleVoices, error: battleVoiceError } = useBattleVoiceCatalog();
  const battleVoiceCount = battleVoices?.length ?? null;

  useEffect(() => {
    if (initialCharacterId) setView(current =>
      current.kind === 'voice' && current.characterId === initialCharacterId && current.voiceKind === initialVoiceKind
        ? current
        : { kind: 'voice', characterId: initialCharacterId, voiceKind: initialVoiceKind });
  }, [initialCharacterId, initialVoiceKind]);

  const load = useCallback(async (nextPage: number, append: boolean) => {
    const currentRequest = ++requestId.current;
    if (append) setLoadingMore(true);
    else setLoading(true);
    try {
      const options = {
        // Submitting the game-settings search always searches across every
        // category, even when the user opened a category list first.
        category: query.trim() ? null : category,
        query: query.trim(),
        excludedEntryIds: query.trim() ? undefined : CHARACTER_WITHOUT_VOICE_PROFILE_IDS,
        page: nextPage,
        pageSize: 40,
      };
      const response = await searchLocalGameSettings(options);
      if (!response) throw new Error('本地游戏设定不存在');
      if (currentRequest !== requestId.current) return;
      setCategories(response.categories);
      setEntries((current) => append ? [...current, ...response.entries] : response.entries);
      setPage(response.pagination.page);
      setTotalPages(response.pagination.totalPages);
      setTotal(response.pagination.total);
      setError(null);
    } catch (caught) {
      if (currentRequest === requestId.current) {
        setError(actionFailure(caught, '游戏设定加载失败'));
      }
    } finally {
      if (currentRequest === requestId.current) {
        setLoading(false);
        setLoadingMore(false);
      }
    }
  }, [category, query]);

  useEffect(() => {
    if (query.trim() && renderSearchResults) return;
    const timer = setTimeout(() => void load(1, false), 260);
    return () => clearTimeout(timer);
  }, [load, query, renderSearchResults]);

  const handleBack = useCallback(() => {
    const parent = gameSettingsParentView(view);
    if (parent) {
      if (view.kind === 'voice' && !view.fromSearch && (returnToSource || view.voiceKind === 'character')) onCharacterBack?.();
      setView(returnToSource && view.kind === 'voice' && !view.fromSearch ? { kind: 'catalog' } : parent);
      return true;
    }
    if (query.trim()) {
      setQuery('');
      return true;
    }
    if (category) {
      setCategory(null);
      return true;
    }
    return false;
  }, [category, onCharacterBack, query, returnToSource, setCategory, setQuery, view]);

  // The focused route owns Android Back and swipe-pop. Register only its
  // internal transition, so child/parent listener order cannot skip a level.
  useLayoutEffect(() => {
    backHandlerRef.current = handleBack;
    return () => {
      if (backHandlerRef.current === handleBack) backHandlerRef.current = null;
    };
  }, [backHandlerRef, handleBack]);

  const selectedCategory = query.trim() ? undefined : categories.find((item) => item.code === category);
  const showEntries = category !== null || query.trim().length > 0;
  const openEntry = (entry: GameSettingEntry) => {
    if (isGameSettingReaderCategory(entry.category)) setView({ kind: 'reader', entryId: entry.id, category: entry.category });
    else if (gameSettingAction(entry) === 'voice') setView({ kind: 'voice', characterId: entry.id.replace(/^characters:/, ''), voiceKind: 'character' });
    else setView({ kind: 'entry', entry });
  };

  if (view.kind === 'entry') return <GameSettingNameReader key={view.entry.id} header={header} entry={view.entry} japaneseEnabled={japaneseEnabled} onBack={onBack} />;

  if (view.kind === 'voice') {
    return <CharacterVoicePanel key={`${view.voiceKind}:${view.characterId}`} voiceKind={view.voiceKind} characterId={view.characterId} header={<>{header}<ArchiveLinks key={view.characterId} owner="characters" id={view.characterId}/></>} language={language} languageReady={languageReady} foreignVoiceLanguage={foreignVoiceLanguage} initialIndex={view.fromSearch ? undefined : initialVoiceIndex} initialLineId={view.lineId ?? initialVoiceLineId} initialWord={initialWord} onLanguageChange={onLanguageChange} onBack={onBack} />;
  }

  if (view.kind === 'battle-roster') {
    return <BattleVoiceRoster
      header={header}
      onBack={onBack}
      onSelect={(characterId) => {
        setView({ kind: 'voice', characterId, voiceKind: 'battle' });
      }}
      japaneseEnabled={japaneseEnabled}
    />;
  }

  if (view.kind === 'reader') {
    // Blind listening applies to audio transcripts. Text-only books/documents
    // remain readable in the voice's primary language without changing the saved mode.
    return <GameSettingTextReaderPanel header={header} entryId={view.entryId} category={view.category} language={displayLanguage === 'none' ? (japaneseEnabled ? 'ja' : 'en') : displayLanguage} onLanguageChange={onLanguageChange} searchQuery={query.trim()} japaneseEnabled={japaneseEnabled} onBack={onBack} />;
  }

  if (query.trim() && renderSearchResults) return renderSearchResults(<>{header}{!hideSearchField ? <View style={styles.globalSearch}><GameContentSearchField query={query} onSubmit={setQuery} /></View> : null}</>, openEntry, (match) => setView({ kind: 'voice', characterId: match.characterId, voiceKind: match.voiceKind, lineId: match.lineId, fromSearch: true }));

  const categoryBar = (
      <View style={[styles.resultHeader, styles.stickyCategory]}>
        <View style={styles.resultTitleRow}>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel={english ? 'Back to game archive' : '返回游戏设定'} onPress={onBack} style={styles.backButton}><ReaderControlIcon kind="back" size={22} color={colors.foreground} /></TouchableOpacity>
          <View style={{flexShrink:1}}>
            <Text style={styles.resultTitle}>{selectedCategory ? english ? primaryCategoryLabel(selectedCategory, japaneseEnabled) : secondaryCategoryLabel(selectedCategory) : english ? 'Search results' : '搜索结果'}</Text>
            <Text style={styles.resultSubtitle}>{selectedCategory ? english ? secondaryCategoryLabel(selectedCategory) : primaryCategoryLabel(selectedCategory, japaneseEnabled) : japaneseEnabled ? '検索結果' : 'Search results'}</Text>
          </View>
        </View>
        <View style={styles.resultActions}>
          <Text style={styles.resultCount}>{total.toLocaleString()} {english ? 'items' : selectedCategory ? categoryCountUnit(selectedCategory.code) : '项'}</Text>
          {category ? <TouchableOpacity onPress={() => { setQuery(''); setCategory(null); }}><Text style={styles.allCategories}>{english ? 'All categories' : '全部分类'}</Text></TouchableOpacity> : null}
        </View>
      </View>

  );
  const listHeader = <>
    {header}
    {!hideSearchField ? <View style={styles.hero}>
      <View style={styles.globalSearch}><GameContentSearchField query={query} onSubmit={setQuery} /></View>
    </View> : null}
    {!showEntries && (
      <View style={styles.categorySection}>
        <View style={styles.resultHeader}>
          <Text style={styles.resultTitle}>{english ? 'Game archive' : '游戏设定'}</Text>
          <Text style={styles.resultCount}>{total.toLocaleString()} {english ? 'items' : '项'}</Text>
        </View>
        {error ? <TouchableOpacity onPress={()=>void load(1,false)}><Text style={styles.emptyText}>{error} · {english?"Retry":"重试"}</Text></TouchableOpacity> : null}
        {loading && !categories.length ? <ActivityIndicator color={colors.primary}/> : null}
        <ArchiveDirectory active={archiveSection} setActive={setArchiveSection} categories={categories} battleCount={battleVoiceCount} battleError={battleVoiceError}
          onOpen={code=>code==="battle"?setView({kind:"battle-roster"}):setCategory(code)} />
      </View>
    )}
  </>;

  return <FlatList
    key={category ?? 'directory'}
    data={showEntries ? [null, ...entries] : []}
    stickyHeaderIndices={showEntries ? [1] : undefined}
    keyExtractor={(item) => item?.id ?? 'category-bar'}
    contentContainerStyle={styles.content}
    ListHeaderComponent={listHeader}
    renderItem={({ item }) => item === null ? categoryBar : (
      <TouchableOpacity accessibilityRole="button" activeOpacity={0.84} onPress={() => openEntry(item)} style={styles.entryCard}>
        <ArchiveThumbnail id={item.id} />
        <View style={styles.entryCopy}>
          <Text style={styles.entryPrimary}>{japaneseEnabled ? item.ja || '日本語名称未収録' : item.en}</Text>
          <Text style={styles.entrySecondary}>{item.zh}</Text>
          {item.meta ? <Text style={styles.entryMeta}>{japaneseEnabled && item.metaJa ? item.metaJa : item.meta}</Text> : null}
        </View>
      </TouchableOpacity>
    )}
    ListFooterComponent={showEntries && entries.length === 0 ? (
      <View style={styles.empty}>
        {loading ? <ActivityIndicator color={colors.primary} /> : null}
        <Text style={styles.emptyText}>{english ? (loading ? 'Loading game archive…' : error || 'No matches') : loading ? '正在读取最新游戏设定…' : error || '没有找到匹配的内容'}</Text>
      </View>
    ) : loadingMore ? <ActivityIndicator style={styles.footer} color={colors.primary} /> : null}
    onEndReached={() => {
      if (showEntries && !loading && !loadingMore && page < totalPages) void load(page + 1, true);
    }}
    onEndReachedThreshold={0.35}
    showsVerticalScrollIndicator={false}
  />;
}

const createStyles = (colors: ThemePalette) => StyleSheet.create({
  globalSearch: { flexDirection: 'row', marginTop: spacing.md },
  nameBack: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 44 },
  nameLanguage: { color: colors.mutedForeground, fontSize: 11, marginTop: spacing.lg, marginBottom: spacing.xs },
  nameValue: { color: colors.foreground, fontSize: typography.sizes.lg, lineHeight: 27, fontWeight: '600' },
  nameCard: { alignItems: 'flex-start', padding: spacing.lg, borderRadius: surfaceRadius.card, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  content: { padding: spacing.md, paddingBottom: spacing.xl, gap: layoutSpacing.card },
  hero: { paddingHorizontal: spacing.xs, paddingTop: spacing.sm },
  searchBox: { marginTop: layoutSpacing.section, height: 50, flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.md, borderRadius: surfaceRadius.card, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  searchGlyph: { marginRight: spacing.sm, color: colors.mutedForeground, fontSize: 25 },
  searchInput: { flex: 1, height: '100%', color: colors.foreground, fontSize: typography.sizes.sm },
  categorySection: { gap: layoutSpacing.group },
  stickyCategory: { backgroundColor: colors.background, paddingVertical: spacing.sm, marginBottom: 0 },
  resultHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: spacing.xs, marginBottom: spacing.sm },
  resultTitleRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  backButton: { width: 38, height: 38, alignItems: 'center', justifyContent: 'center', borderRadius: borderRadius.full, backgroundColor: colors.muted },
  resultTitle: { color: colors.foreground, fontSize: typography.sizes.base, fontWeight: typography.weights.bold },
  resultSubtitle: { marginTop: 2, color: colors.mutedForeground, fontSize: 10 },
  resultActions: { alignItems: 'flex-end', gap: spacing.xs },
  resultCount: { color: colors.mutedForeground, fontSize: typography.sizes.xs },
  allCategories: { color: colors.primaryDark, fontSize: typography.sizes.xs, fontWeight: typography.weights.semibold },
  entryCard: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.lg, borderRadius: surfaceRadius.card, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  entryCopy: { flex: 1, minWidth: 0 },
  entryPrimary: { color: colors.foreground, fontSize: typography.sizes.base, lineHeight: 22, fontWeight: typography.weights.semibold },
  kindBadge: { paddingHorizontal: spacing.sm, paddingVertical: 3, borderRadius: borderRadius.full, overflow: 'hidden', backgroundColor: colors.primarySoft, color: colors.primaryDark, fontSize: 10, fontWeight: typography.weights.bold },
  entrySecondary: { marginTop: spacing.xs, color: colors.mutedForeground, fontSize: typography.sizes.sm },
  entryMeta: { marginTop: spacing.sm, color: colors.primaryDark, fontSize: 10 },
  empty: { minHeight: 180, alignItems: 'center', justifyContent: 'center', gap: spacing.md },
  emptyText: { color: colors.mutedForeground, textAlign: 'center' },
  footer: { padding: spacing.xl },
});
