import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import { readingWord } from '../../shared/reading-library';
import { deletePrivateMaterial, hasArchivedSampleData, starMaterial, type ShelfEntry } from '../lib/reading-library';
import { readReadingPlans } from '../lib/reading-plan';
import { borderRadius, spacing, surfaceRadius, typography, type ThemePalette } from '../theme';
import { useAppTheme, useThemeStyles } from './AppThemeProvider';
import { ReaderControlIcon } from './ReaderControlIcon';
import { FavoriteIcon } from './FavoriteIcon';
import { SelectionSheet } from './SelectionSheet';

type Props = {
  account: string;
  books: ShelfEntry[];
  onBack: () => void;
  onOpen: (book: ShelfEntry) => void;
  onPlan: (book: ShelfEntry) => void;
  onImport: () => void;
  onDecks: () => void;
  onMarks: () => void;
  onLookup: (word: string) => void;
  onReload: () => void;
};

const filters = ['全部', '文章', '书籍', '收藏', '已导入'] as const;
type Filter = typeof filters[number];
type Counts = { study: number; known: number };
const covers = {
  'sample-sound-map': ['headphones', 'primarySoft', 'primaryDark'],
  'sample-window-garden': ['sun', 'warningLight', 'warning'],
  'sample-repair-bench': ['coffee', 'infoLight', 'info'],
  'sample-last-ferry': ['anchor', 'primarySoft', 'primaryDark'],
} as const;

function matches(book: ShelfEntry, filter: Filter, query: string) {
  if (filter === '收藏' && !book.starred) return false;
  if (filter === '已导入' && !book.id.startsWith('private-')) return false;
  if (filter === '文章' && book.kind !== 'article') return false;
  if (filter === '书籍' && book.kind !== 'book') return false;
  return !query || book.title.toLowerCase().includes(query) || book.author.toLowerCase().includes(query);
}

function progress(book: ShelfEntry) {
  let before = 0, total = 0, current = 0;
  for (const [i, chapter] of book.chapters.entries()) {
    if (book.position?.chapterId === chapter.id) { current = i; before = total; }
    total += chapter.count;
  }
  const position = book.position;
  const count = book.kind === 'article' ? total + ' 段' : book.chapters.length + ' 章';
  const chapter = book.chapters.length > 1 ? '第 ' + (current + 1) + ' 章 · ' : '';
  return {
    label: position ? chapter + '第 ' + (position.paragraphIndex + 1) + ' / ' + book.chapters[current].count + ' 段' : count,
    ratio: position ? (before + position.paragraphIndex + 1) / total : 0,
  };
}

function findWord(query: string) {
  try { return readingWord(query); } catch { return null; }
}

export function ReadingShelf(props: Props) {
  return <Shelf key={props.account} {...props} />;
}

function Shelf({ account, books, onBack, onOpen, onPlan, onImport, onDecks, onMarks, onLookup, onReload }: Props) {
  const styles = useThemeStyles(createStyles);
  const { colors } = useAppTheme();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<Filter>('全部');
  const [counts, setCounts] = useState<Map<string, Counts>>();
  const [archived, setArchived] = useState(false);
  const [planError, setPlanError] = useState('');
  const [retry, setRetry] = useState(0);
  const [removing, setRemoving] = useState<ShelfEntry>();
  const [busy, setBusy] = useState<string>();
  const [failure, setFailure] = useState<{ id: string; message: string }>();
  const writing = useRef(false);

  useEffect(() => {
    let live = true;
    setPlanError('');
    setCounts(undefined);
    void Promise.all([readReadingPlans(account, books), hasArchivedSampleData(account)]).then(([plans, hasArchived]) => {
      if (!live) return;
      setArchived(hasArchived);
      const result = new Map<string, Counts>();
      for (const book of books) {
        const plan = plans.get(book.id);
        if (!plan) throw new Error('无法读取「' + book.title + '」的词汇计划。');
        const values = Object.values(plan);
        const study = values.filter(state => state === 'study').length;
        result.set(book.id, { study, known: values.length - study });
      }
      setCounts(result);
    }).catch(error => {
      if (live) setPlanError(error instanceof Error ? error.message : '无法加载词汇计划，请重试。');
    });
    return () => { live = false; };
  }, [account, books, retry]);

  const query = search.trim().toLowerCase();
  const word = findWord(query);
  const { entries, suggestion } = useMemo(() => {
    const entries = books.filter(book => matches(book, filter, query));
    if (query || filter !== '全部') return { entries };
    // The shelf is sorted by last read. Otherwise surface the largest explicit study list.
    let suggestion = entries.find(book => book.position);
    if (!suggestion && counts) {
      let most = 0;
      for (const book of entries) {
        const n = counts.get(book.id)?.study;
        if (n && n > most) { suggestion = book; most = n; }
      }
    }
    if (suggestion && suggestion !== entries[0]) {
      entries.splice(entries.indexOf(suggestion), 1);
      entries.unshift(suggestion);
    }
    return { entries, suggestion };
  }, [books, filter, query, counts]);

  const update = async (book: ShelfEntry, action: 'star' | 'delete') => {
    if (writing.current) return;
    writing.current = true;
    setBusy(book.id);
    setFailure(undefined);
    try {
      if (action === 'delete') await deletePrivateMaterial(account, book.id);
      else await starMaterial(account, book.id, !book.starred);
      setRemoving(undefined);
      onReload();
    } catch (error) {
      setFailure({ id: book.id, message: error instanceof Error ? error.message : '书架未能保存，请重试。' });
    } finally {
      writing.current = false;
      setBusy(undefined);
    }
  };

  const renderBook = ({ item: book }: { item: ShelfEntry }) => {
    const imported = book.id.startsWith('private-');
    const plan = counts?.get(book.id);
    const { label, ratio } = progress(book);
    const featured = book === suggestion;
    const [icon, tint, ink] = covers[book.id as keyof typeof covers]
      ?? [book.kind === 'article' ? 'file-text' : 'book-open', 'muted', 'primaryDark'] as const;
    const [title, translation] = imported && !book.credit ? [book.title] : book.title.split(' · ');
    const instruction = book.sampleUpdated ? '打开新版' : book.position ? '继续阅读' : '开始阅读';
    return <View style={[styles.card, featured && styles.featured]}>
      <View style={styles.top}>
        <Pressable accessibilityRole="button" accessibilityLabel={instruction + '，' + book.title}
          onPress={() => onOpen(book)} style={({ pressed }) => [styles.summary, pressed && styles.pressed]}>
          <View style={[styles.cover, { backgroundColor: colors[tint] }]}>
            <Feather name={icon} color={colors[ink]} size={24} />
            <Text style={styles.kind}>{book.kind === 'article' ? '文章' : '书籍'}</Text>
          </View>
          <View style={styles.info}>
            {featured && <Text style={styles.action}>{book.position ? '继续阅读' : '推荐阅读 · 待学词最多'}</Text>}
            <Text style={styles.title}>{title}</Text>
            {!!translation && <Text style={styles.translation}>{translation}</Text>}
            <Text style={styles.meta}>{[book.author, book.license, label].filter(Boolean).join(' · ')}</Text>
            {book.sampleUpdated && <Text style={styles.action}>内容已更新，点此从头阅读新版 ›</Text>}
          </View>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel={(book.starred ? '取消收藏' : '收藏') + '，' + book.title}
          accessibilityState={{ selected: book.starred, disabled: !!busy }} disabled={!!busy}
          style={styles.iconButton} onPress={() => void update(book, 'star')}>
          <FavoriteIcon selected={book.starred} loading={busy === book.id && !removing} size={20} diameter={34} />
        </Pressable>
      </View>
      {book.position && <View style={styles.track}><View style={[styles.fill, { flex: ratio }]} /></View>}
      <View style={styles.bottom}>
        <Pressable accessibilityRole="button" accessibilityLabel={'词汇计划，' + book.title} style={styles.plan} onPress={() => onPlan(book)}>
          <Feather name="list" size={16} color={colors.primary} />
          <Text style={styles.action}>词汇计划</Text>
          {!!plan && (plan.study > 0 || plan.known > 0) && <Text style={styles.meta}>{plan.study} 待学 · {plan.known} 已知</Text>}
          <ReaderControlIcon kind="forward" size={16} color={colors.primary} />
        </Pressable>
        {imported && <Pressable accessibilityRole="button" accessibilityLabel={'删除，' + book.title}
          style={styles.iconButton} disabled={!!busy} onPress={() => { setFailure(undefined); setRemoving(book); }}>
          <Feather name="trash-2" size={17} color={colors.mutedForeground} />
        </Pressable>}
      </View>
      {!removing && failure?.id === book.id && <Text accessibilityRole="alert" style={styles.rowError}>{failure.message}</Text>}
    </View>;
  };

  const header = <View style={styles.tools}>
    <View style={styles.shortcuts}>
      <Pressable accessibilityRole="button" onPress={onMarks} style={styles.shortcut}>
        <Feather name="bookmark" color={colors.primary} size={18} />
        <Text style={styles.action}>我的摘录</Text>
      </Pressable>
      <View style={styles.divider} />
      <Pressable accessibilityRole="button" onPress={onDecks} style={styles.shortcut}>
        <Feather name="layers" color={colors.primary} size={18} />
        <Text style={styles.action}>个人牌组</Text>
      </Pressable>
    </View>
    {archived && <Text accessibilityLiveRegion="polite" style={styles.meta}>
      部分示例已更新或本版未收录。旧版收藏、摘录和词汇标记仍保存在本机，原文版本匹配时可查看。
    </Text>}
    <View style={styles.search}>
      <Feather name="search" color={colors.mutedForeground} size={18} />
      <TextInput accessibilityLabel="搜索书名、作者或英文单词" value={search}
        onChangeText={setSearch} autoCorrect={false} autoCapitalize="none" returnKeyType="search"
        onSubmitEditing={event => { const key = findWord(event.nativeEvent.text); if (key) onLookup(key); }}
        placeholder="书名、作者或英文单词" placeholderTextColor={colors.mutedForeground} style={styles.input} />
      {!!search && <Pressable accessibilityRole="button" accessibilityLabel="清空搜索" style={styles.iconButton} onPress={() => setSearch('')}>
        <ReaderControlIcon kind="close" size={18} color={colors.mutedForeground} />
      </Pressable>}
    </View>
    {word && <Pressable accessibilityRole="button" style={styles.lookup} onPress={() => onLookup(word)}>
      <Text style={[styles.action, styles.grow]}>在全书架查找「{word}」的出处</Text>
      <ReaderControlIcon kind="forward" size={17} color={colors.primary} />
    </Pressable>}
    <View style={styles.filters}>
      {filters.map(value => <Pressable key={value} accessibilityRole="tab" accessibilityState={{ selected: filter === value }}
        style={[styles.filter, filter === value && styles.selected]} onPress={() => setFilter(value)}>
        <Text style={[styles.filterLabel, filter === value && styles.action]}>{value}</Text>
      </Pressable>)}
    </View>
    {!!planError && <View style={styles.bottom}>
      <Text accessibilityRole="alert" style={[styles.error, styles.grow]}>{planError}</Text>
      <Pressable accessibilityRole="button" onPress={() => setRetry(i => i + 1)} style={styles.iconButton}><Text style={styles.action}>重试</Text></Pressable>
    </View>}
  </View>;

  const dismiss = () => { if (!writing.current) { setRemoving(undefined); setFailure(undefined); } };
  return <View style={styles.page}>
    <View style={styles.toolbar}>
      <Pressable accessibilityRole="button" accessibilityLabel="返回" onPress={onBack} style={styles.iconButton}>
        <ReaderControlIcon kind="back" color={colors.foreground} />
      </Pressable>
      <Text style={styles.heading}>阅读书架</Text>
      <Pressable accessibilityRole="button" onPress={onImport} style={styles.import}>
        <Feather name="plus" size={18} color={colors.primaryForeground} />
        <Text style={styles.importText}>导入</Text>
      </Pressable>
    </View>
    <FlatList data={entries} renderItem={renderBook} keyExtractor={book => book.id}
      keyboardShouldPersistTaps="handled" contentContainerStyle={styles.list} ListHeaderComponent={header}
      ListEmptyComponent={<View style={styles.empty}>
        <Text style={styles.translation}>{query ? '没有匹配的书名或作者' : filter === '收藏' ? '点亮作品旁的星标，就能在这里找到它。' : filter === '已导入' ? '还没有导入个人读物。' : '暂时没有相关作品。'}</Text>
        {query || filter === '收藏'
          ? <Pressable accessibilityRole="button" onPress={() => { setSearch(''); setFilter('全部'); }} style={styles.shortcut}><Text style={styles.action}>查看全部作品</Text></Pressable>
          : <Pressable accessibilityRole="button" onPress={onImport} style={styles.shortcut}><Text style={styles.action}>导入阅读材料</Text></Pressable>}
      </View>} />
    <Modal transparent visible={!!removing} animationType="fade" onRequestClose={dismiss}>
      {!!removing && <SelectionSheet title="删除个人读物" onClose={dismiss}>
        <Text style={styles.title}>{removing.title}</Text>
        <Text style={styles.translation}>将一并删除本机的阅读进度、词汇计划、摘录和主例句。删除后无法恢复。</Text>
        {failure?.id === removing.id && <Text accessibilityRole="alert" style={styles.error}>{failure.message}</Text>}
        <View style={styles.bottom}>
          <Pressable accessibilityRole="button" style={styles.shortcut} disabled={!!busy} onPress={dismiss}><Text style={styles.action}>取消</Text></Pressable>
          <Pressable accessibilityRole="button" style={styles.danger} disabled={!!busy} onPress={() => void update(removing, 'delete')}>
            {busy ? <ActivityIndicator color={colors.error} /> : <Text style={styles.error}>确认删除</Text>}
          </Pressable>
        </View>
      </SelectionSheet>}
    </Modal>
  </View>;
}

const createStyles = (c: ThemePalette) => StyleSheet.create({
  page: { flex: 1, alignSelf: 'center', width: '100%', maxWidth: 820, backgroundColor: c.background },
  toolbar: { flexDirection: 'row', alignItems: 'center', paddingVertical: spacing.sm, paddingRight: spacing.lg, paddingLeft: spacing.xs },
  iconButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  heading: { flex: 1, color: c.foreground, fontSize: typography.sizes.xl, fontWeight: '700' },
  import: { minHeight: 42, paddingHorizontal: spacing.lg, flexDirection: 'row', gap: spacing.xs, alignItems: 'center', borderRadius: borderRadius.full, backgroundColor: c.primary },
  importText: { color: c.primaryForeground, fontSize: typography.sizes.sm, fontWeight: '600' },
  list: { paddingHorizontal: spacing.md, paddingBottom: spacing['2xl'] },
  tools: { gap: spacing.md, paddingBottom: spacing.md },
  shortcuts: { flexDirection: 'row', alignItems: 'center', borderRadius: surfaceRadius.card, backgroundColor: c.primarySoft },
  shortcut: { flex: 1, flexDirection: 'row', minHeight: 48, alignItems: 'center', justifyContent: 'center', gap: spacing.sm },
  divider: { backgroundColor: c.primary, opacity: 0.24, width: 1, height: 18 },
  search: { flexDirection: 'row', alignItems: 'center', backgroundColor: c.surface, gap: spacing.sm, borderRadius: surfaceRadius.card, paddingLeft: spacing.md, borderWidth: 1, borderColor: c.border },
  input: { flex: 1, minWidth: 0, minHeight: 46, paddingRight: spacing.sm, color: c.foreground, fontSize: typography.sizes.base },
  grow: { flex: 1, minWidth: 0 },
  lookup: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, padding: spacing.md, borderRadius: borderRadius.md, backgroundColor: c.primarySoft },
  filters: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'stretch', gap: spacing.xs },
  filter: { flex: 1, alignItems: 'center', justifyContent: 'center', minHeight: 40, borderRadius: borderRadius.md },
  filterLabel: { fontSize: typography.sizes.sm, color: c.knowledgeForeground, textAlign: 'center' },
  selected: { backgroundColor: c.primarySoft },
  action: { color: c.primaryDark, fontSize: typography.sizes.sm, fontWeight: '600', lineHeight: 20 },
  card: { borderRadius: surfaceRadius.card, borderWidth: 1, borderColor: c.border, backgroundColor: c.surface, marginBottom: spacing.md, paddingRight: spacing.xs, paddingLeft: spacing.md },
  featured: { borderColor: c.primary },
  top: { flexDirection: 'row', alignItems: 'flex-start', paddingTop: spacing.xs },
  summary: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', paddingTop: spacing.sm, paddingBottom: spacing.md, gap: spacing.md },
  cover: { width: 60, minHeight: 78, alignItems: 'center', justifyContent: 'center', borderRadius: borderRadius.md, gap: spacing.sm },
  kind: { fontSize: typography.sizes.xs, fontWeight: '600', color: c.foreground },
  info: { flex: 1, minWidth: 0, gap: spacing.xs },
  title: { fontSize: typography.sizes.lg, lineHeight: 24, color: c.foreground, fontWeight: '700' },
  translation: { fontSize: typography.sizes.sm, lineHeight: 22, color: c.knowledgeForeground },
  meta: { fontSize: typography.sizes.xs, lineHeight: 18, color: c.mutedForeground },
  track: { height: 4, flexDirection: 'row', backgroundColor: c.muted, marginBottom: spacing.sm, marginRight: spacing.sm, borderRadius: borderRadius.full },
  fill: { backgroundColor: c.primary, borderRadius: borderRadius.full },
  bottom: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  plan: { flex: 1, flexWrap: 'wrap', flexDirection: 'row', minHeight: 44, gap: spacing.sm, alignItems: 'center' },
  pressed: { opacity: 0.75 },
  empty: { alignItems: 'center', gap: spacing.md, padding: spacing.xl },
  error: { color: c.error, fontSize: typography.sizes.sm, lineHeight: 22 },
  rowError: { color: c.error, fontSize: typography.sizes.sm, lineHeight: 22, paddingVertical: spacing.sm },
  danger: { flex: 1, minHeight: 48, borderRadius: borderRadius.md, backgroundColor: c.errorLight, alignItems: 'center', justifyContent: 'center' },
});
