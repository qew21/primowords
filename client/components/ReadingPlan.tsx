import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import type { ReadingAnchor } from '../../shared/reading-library';
import { getBookVocabulary, type BookInfo } from '../lib/reading-library';
import {
  filterReadingWords, prepareReadingPlan, readReadingPlan, readingPlanSummary, setReadingWordStatus,
  type PlanFilter, type PlanWord, type ReadingPlanState,
} from '../lib/reading-plan';
import { initializeWebContentStudyData } from '../lib/web-content-study-data';
import { lookupSentenceWord } from '../lib/sentence-tools';
import { borderRadius, spacing, typography, type ThemePalette } from '../theme';
import { useAppTheme, useThemeStyles } from './AppThemeProvider';
import { ReaderControlIcon } from './ReaderControlIcon';

type Props = {
  account: string;
  book: BookInfo;
  onBack: () => void;
  onOpen: (anchor: ReadingAnchor, word: string) => void;
};

const filters: [PlanFilter, string][] = [
  ['all', '全部'], ['frequent', '高频'], ['study', '待学'], ['known', '已掌握'], ['unmarked', '未标记'],
];

function WordCheck({ word }: { word: string }) {
  const styles = useThemeStyles(createStyles);
  const [answer, setAnswer] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const reveal = async () => {
    setBusy(true);
    setError('');
    try {
      if (Platform.OS === 'web') await initializeWebContentStudyData('lexical');
      const entry = lookupSentenceWord(word);
      setAnswer(entry.definition ? [entry.phonetic, entry.definition].filter(Boolean).join('\n') : '本地词典未收录这个词，可查看原文判断。');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : '词典读取失败');
    } finally {
      setBusy(false);
    }
  };
  return <>
    <Text selectable style={styles.question}>{word}</Text>
    {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
    {answer ? <Text selectable style={styles.definition}>{answer}</Text>
      : <Pressable accessibilityRole="button" disabled={busy} onPress={() => void reveal()} style={styles.outline}>
        <Text style={styles.action}>{busy ? '正在查词…' : error ? '重新查词' : '显示释义'}</Text>
      </Pressable>}
  </>;
}

export function ReadingPlan(props: Props) {
  return <PlanContent key={JSON.stringify([props.account, props.book.id, props.book.revision])} {...props} />;
}

function PlanContent({ account, book, onBack, onOpen }: Props) {
  const styles = useThemeStyles(createStyles);
  const { colors } = useAppTheme();
  // A shelf refresh may create a new BookInfo object after every mark. The revision
  // key above keeps this sorted vocabulary snapshot stable for the current book.
  const target = useRef(book).current;
  const [plan, setPlan] = useState<ReturnType<typeof prepareReadingPlan> | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<PlanFilter>('all');
  const [alphabetical, setAlphabetical] = useState(false);
  const [search, setSearch] = useState('');
  const [practice, setPractice] = useState<PlanWord[] | null>(null);
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const [failure, setFailure] = useState<{ word: string; message: string } | null>(null);

  useEffect(() => {
    let active = true;
    setError('');
    void Promise.all([getBookVocabulary(account, target), readReadingPlan(account, target)])
      .then(([words, marks]) => { if (active) setPlan(prepareReadingPlan(words, marks)); })
      .catch(caught => { if (active) setError(caught instanceof Error ? caught.message : '预习词表读取失败'); });
    return () => { active = false; };
  }, [account, target, attempt]);

  const summary = useMemo(() => plan && readingPlanSummary(plan.frequency, plan.marks), [plan]);
  const rows = useMemo(() => plan && filterReadingWords(alphabetical ? plan.alphabetical : plan.frequency,
    plan.marks, filter, search), [plan, alphabetical, filter, search]);

  const mark = async (word: string, state: ReadingPlanState) => {
    if (!plan || saving.current) return;
    saving.current = true;
    setBusy(true);
    setFailure(null);
    const next = !practice && plan.marks[word] === state ? null : state;
    try {
      await setReadingWordStatus(account, target, word, next);
      const marks = Object.assign(Object.create(null), plan.marks);
      if (next) marks[word] = next;
      else delete marks[word];
      setPlan({ ...plan, marks });
      if (practice) setStep(index => index + 1);
    } catch (caught) {
      setFailure({ word, message: caught instanceof Error ? caught.message : '标记失败，请重试。' });
    } finally {
      setBusy(false);
      saving.current = false;
    }
  };

  const actions = (item: PlanWord) => <View style={styles.row}>
    {(['study', 'known'] as const).map(state => {
      const selected = plan?.marks[item.word] === state && !practice;
      const label = state === 'known' ? '已掌握' : '待学';
      return <Pressable key={state} accessibilityRole="button" accessibilityState={{ selected, disabled: busy }}
        accessibilityLabel={`${item.word}，${selected ? '取消' : '标记为'}${label}`} disabled={busy}
        onPress={() => void mark(item.word, state)} style={[styles.mark, selected && styles.active]}>
        <Text style={selected ? styles.activeLabel : styles.action}>{label}</Text>
      </Pressable>;
    })}
  </View>;
  const source = (item: PlanWord) => <Pressable accessibilityRole="button"
    accessibilityLabel={`查看 ${item.word} 的原文`} style={practice ? styles.outline : styles.source} onPress={() => onOpen(item.anchor, item.word)}>
    {!practice && <Text style={styles.word}>{item.word}</Text>}
    <Text style={styles.hint}>{item.paragraphs} 段 · <Text style={styles.action}>查看原文 ›</Text></Text>
  </Pressable>;
  const failureFor = (word: string) => failure?.word === word
    ? <Text accessibilityRole="alert" style={styles.error}>{failure.message}</Text> : null;
  const current = practice?.[step];

  return <View style={styles.screen}>
    <View style={styles.header}>
      <Pressable accessibilityRole="button" accessibilityLabel="返回" style={styles.back} onPress={onBack}>
        <ReaderControlIcon kind="back" color={colors.foreground} />
      </Pressable>
      <View style={styles.grow}>
        <Text style={styles.heading}>阅读计划</Text>
        <Text style={styles.hint}>{book.title}</Text>
      </View>
    </View>
    {error ? <View style={styles.panel}>
      <Text accessibilityRole="alert" style={styles.error}>{error}</Text>
      <Pressable accessibilityRole="button" style={styles.outline} onPress={() => setAttempt(value => value + 1)}>
        <Text style={styles.action}>重新读取词表</Text>
      </Pressable>
    </View> : !summary || !rows ? <ActivityIndicator accessibilityLabel="正在读取词表" color={colors.primary} />
      : summary.coverage === null ? <Text style={styles.hint}>这篇材料没有可预习的英文词条。</Text>
        : practice ? <ScrollView contentContainerStyle={styles.panel}>
          {current ? <>
            <Text style={styles.hint}>推荐练习 · {step + 1} / {practice.length}</Text>
            <WordCheck key={current.word} word={current.word} />
            {source(current)}
            {actions(current)}
            {failureFor(current.word)}
          </> : <Text style={styles.heading}>本轮完成，共练习 {practice.length} 个词。</Text>}
          <Pressable accessibilityRole="button" style={styles.outline} disabled={busy} onPress={() => setPractice(null)}>
            <Text style={styles.action}>返回预习词表</Text>
          </Pressable>
        </ScrollView>
          : <FlatList data={rows} keyboardShouldPersistTaps="handled" keyExtractor={row => row.word}
            ListHeaderComponent={<View style={styles.controls}>
              <View style={styles.panel}>
                <View style={styles.between}>
                  <Text style={styles.heading}>掌握覆盖率 {summary.coverage}%</Text>
                  <Text style={styles.hint}>已掌握 {summary.known} / {summary.total} · 待学 {summary.study}</Text>
                </View>
                <View style={styles.track}><View style={[styles.progress, { width: `${summary.coverage}%` }]} /></View>
                <Text style={styles.hint}>按本书去重词条统计，仅计入你在本机标记的已掌握词。</Text>
                {summary.practice.length > 0 && <View style={styles.row}>
                  <Pressable accessibilityRole="button" style={styles.primary} onPress={() => {
                    setPractice(summary.practice); setStep(0); setFailure(null);
                  }} disabled={busy}>
                    <Text style={styles.activeLabel}>练习 {summary.practice.length} 词</Text>
                  </Pressable>
                  <Text style={[styles.hint, styles.grow]}>优先待学词，再按出现段落数推荐。</Text>
                </View>}
              </View>
              <TextInput accessibilityLabel="搜索本书词汇" autoCapitalize="none" autoCorrect={false} value={search} onChangeText={setSearch}
                placeholder="搜索本书词汇" placeholderTextColor={colors.mutedForeground} style={styles.search} />
              <View style={styles.filters}>
                {filters.map(([key, name]) => <Pressable key={key} accessibilityRole="button" accessibilityState={{ selected: filter === key }}
                  style={[styles.filter, filter === key && styles.selected]} onPress={() => setFilter(key)}>
                  <Text style={filter === key ? styles.action : styles.hint}>{name}</Text>
                </Pressable>)}
              </View>
              <View style={styles.between}>
                <Text style={styles.hint}>共 {rows.length} 词{filter === 'frequent' ? ' · 至少出现于 2 段' : ''}</Text>
                <Pressable accessibilityRole="button" style={styles.sort} onPress={() => setAlphabetical(!alphabetical)}>
                  <Text style={styles.action}>{alphabetical ? '字母顺序' : '段落数从多到少'} ⇅</Text>
                </Pressable>
              </View>
            </View>}
            ListEmptyComponent={<Text style={styles.hint}>没有符合筛选条件的词条。</Text>}
            renderItem={({ item }) => <View style={styles.item}>
              <View style={styles.between}>{source(item)}{actions(item)}</View>
              {failureFor(item.word)}
            </View>}
          />}
  </View>;
}

const createStyles = (colors: ThemePalette) => StyleSheet.create({
  screen: { flex: 1, width: '100%', maxWidth: 740, alignSelf: 'center', padding: spacing.lg, gap: spacing.md },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  back: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center' },
  grow: { flex: 1, minWidth: 0 },
  heading: { fontSize: typography.sizes.xl, fontWeight: '700', color: colors.foreground },
  hint: { fontSize: typography.sizes.sm, lineHeight: 21, color: colors.mutedForeground },
  panel: { padding: spacing.lg, gap: spacing.md, borderWidth: 1, borderColor: colors.border, borderRadius: borderRadius.lg, backgroundColor: colors.surface },
  controls: { gap: spacing.sm },
  row: { flexDirection: 'row', gap: spacing.sm, alignItems: 'center' },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: spacing.sm },
  track: { height: 6, borderRadius: 3, backgroundColor: colors.muted },
  progress: { height: 6, borderRadius: 3, backgroundColor: colors.primary },
  primary: { minHeight: 44, justifyContent: 'center', borderRadius: borderRadius.md, backgroundColor: colors.primary, paddingHorizontal: spacing.lg },
  outline: { alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center' },
  search: { fontSize: typography.sizes.base, color: colors.foreground, minHeight: 46, padding: spacing.md, borderWidth: 1, borderRadius: borderRadius.md, borderColor: colors.border, backgroundColor: colors.surface },
  filters: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  filter: { minHeight: 42, paddingHorizontal: spacing.sm, justifyContent: 'center', borderRadius: borderRadius.md },
  selected: { backgroundColor: colors.primarySoft },
  sort: { minHeight: 40, justifyContent: 'center' },
  item: { borderTopWidth: 1, borderColor: colors.border, paddingVertical: spacing.sm },
  source: { flexGrow: 1, flexBasis: 125, justifyContent: 'center', minHeight: 44, gap: spacing.xs },
  word: { fontSize: typography.sizes.base, color: colors.foreground, fontWeight: '600' },
  mark: { minHeight: 42, paddingHorizontal: spacing.md, borderWidth: 1, borderColor: colors.border, borderRadius: borderRadius.md, justifyContent: 'center' },
  active: { backgroundColor: colors.primary, borderColor: colors.primary },
  action: { color: colors.primaryDark, fontWeight: '600', fontSize: typography.sizes.sm, lineHeight: 21 },
  activeLabel: { color: colors.primaryForeground, fontWeight: '600', fontSize: typography.sizes.sm },
  question: { color: colors.foreground, fontWeight: '700', fontSize: typography.sizes['2xl'] },
  definition: { color: colors.foreground, fontSize: typography.sizes.base, lineHeight: 25 },
  error: { color: colors.error, fontSize: typography.sizes.sm, lineHeight: 21 },
});
