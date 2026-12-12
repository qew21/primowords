import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useAppTheme, useThemeStyles } from './AppThemeProvider';
import { spacing, typography, type ThemePalette } from '../theme';
import { splitStudyExampleHighlight } from '../lib/study-example-highlight';
import {
  getReadingExamples, getReadingUserId, readingLocation,
  setPreferredReadingExample, subscribeReadingLibrary, type ReadingExample,
} from '../lib/reading-library';

const PAGE_SIZE = 3;

// A book paragraph can be 10,000 characters. Keep the actual match in the preview
// and only show a paragraph translation alongside the complete paragraph.
function excerptPreview(example: ReadingExample) {
  const parts = splitStudyExampleHighlight(example.en, example.word);
  if (example.en.length <= 400 && (example.zh?.length ?? 0) <= 300) return { parts, preview: null };
  const start = parts[0]?.highlighted ? 0 : parts[0]?.text.length ?? 0;
  const before = Array.from(example.en.slice(0, start));
  const after = Array.from(example.en.slice(start));
  const prefix = before.length > 120 ? '…' + before.slice(-120).join('').replace(/^\S{1,25}\s+/, '') : before.join('');
  const suffix = after.length > 220 ? after.slice(0, 220).join('').replace(/\s+\S{1,25}$/, '') + '…' : after.join('');
  return { parts, preview: splitStudyExampleHighlight(prefix + suffix, example.word) };
}

function Excerpt({ example, busy, onOpen, onToggle, error }: {
  example: ReadingExample;
  busy: boolean;
  onOpen: () => void;
  onToggle: () => void;
  error?: string;
}) {
  const { colors } = useAppTheme();
  const styles = useThemeStyles(createStyles);
  const { parts, preview } = useMemo(() => excerptPreview(example), [example]);
  const [full, setFull] = useState(false);
  const title = example.chapterTitle && example.chapterTitle !== example.title
    ? `${example.title} · ${example.chapterTitle}` : example.title;
  const action = example.preferred ? '取消主例句' : '设为主例句';
  return <View style={styles.excerpt}>
    {(example.preferred || example.saved) && <View style={styles.marker}>
      <Ionicons name={example.preferred ? 'bookmark' : 'book-outline'} size={14} color={colors.primaryDark} />
      <Text style={styles.label}>{example.preferred ? '我的主例句' : '我的摘录'}</Text>
    </View>}
    <Text selectable style={styles.english}>{(preview && !full ? preview : parts).map((part, index) => part.highlighted
      ? <Text key={index} style={styles.highlight}>{part.text}</Text> : part.text)}</Text>
    {!!example.zh && (!preview || full) && <Text selectable style={styles.translation}>{example.zh}</Text>}
    {preview && <Pressable accessibilityRole="button" accessibilityLabel="完整段落" accessibilityState={{ expanded: full }}
      style={styles.button} onPress={() => setFull(!full)}>
      <Text style={styles.action}>{full ? '收起段落' : example.zh ? '展开完整段落和译文' : '展开完整段落'}</Text>
    </Pressable>}
    <View style={styles.actions}>
      <Pressable accessibilityRole="button" accessibilityLabel={`查看原文，${title}`} onPress={onOpen} style={styles.source}>
        <Text style={styles.title}>{title}</Text>
        <Ionicons name="chevron-forward" size={14} color={colors.mutedForeground} />
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel={`${action}，${title}`}
        accessibilityState={{ disabled: busy }} disabled={busy} onPress={onToggle} style={styles.button}>
        <Text style={styles.action}>{action}</Text>
      </Pressable>
    </View>
    {!!error && <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text>}
  </View>;
}

type Props = {
  word: string | null;
  focused: boolean;
  onOpenSource: () => void;
  children: ReactNode;
};

// Keep personal choices outside the cached study queue, its game filters and the audio target.
export function StudyReadingExamples({ word, focused, onOpenSource, children }: Props) {
  const { colors } = useAppTheme();
  const styles = useThemeStyles(createStyles);
  const router = useRouter();
  const [result, setResult] = useState<{ userId: string; examples: ReadingExample[] } | null>(null);
  const [readError, setReadError] = useState('');
  const [retry, setRetry] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [failed, setFailed] = useState<{ id: string; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);

  useEffect(() => {
    if (!word || !focused || !/^[a-z]+(?:['’-][a-z]+)*$/i.test(word)) return;
    let request = 0;
    const load = async () => {
      const id = ++request;
      try {
        const userId = await getReadingUserId();
        if (id !== request) return;
        const examples = await getReadingExamples(userId, word);
        if (id !== request) return;
        setResult({ userId, examples });
        setReadError('');
      } catch (error) {
        if (id !== request) return;
        setResult(null);
        setReadError(error instanceof Error ? error.message : '读取阅读出处失败');
      }
    };
    const unsubscribe = subscribeReadingLibrary(() => {
      if (!saving.current) void load();
    });
    void load();
    return () => { request++; unsubscribe(); };
  }, [focused, word, retry]);

  const toggle = async (example: ReadingExample) => {
    if (saving.current || !result) return;
    saving.current = true;
    setBusy(true);
    setFailed(null);
    try {
      await setPreferredReadingExample(result.userId, example, !example.preferred);
      setExpanded(example.preferred);
      setLimit(PAGE_SIZE);
    } catch (error) {
      const message = error instanceof Error ? error.message : '主例句未保存';
      setFailed({ id: example.id, message });
    } finally {
      saving.current = false;
      setBusy(false);
      setRetry(value => value + 1);
    }
  };
  const render = (example: ReadingExample) => <Excerpt
    key={example.id}
    example={example}
    busy={busy}
    error={failed?.id === example.id ? failed.message : undefined}
    onToggle={() => void toggle(example)}
    onOpen={() => { onOpenSource(); router.push(readingLocation(example)); }}
  />;
  const preferred = result?.examples.find(example => example.preferred);
  const others = result?.examples.filter(example => !example.preferred);
  return <>
    {preferred && render(preferred)}
    {children}
    {!!readError && <Pressable accessibilityRole="button" onPress={() => setRetry(value => value + 1)} style={styles.button}>
      <Text accessibilityLiveRegion="polite" style={styles.error}>{readError} · 重新读取出处</Text>
    </Pressable>}
    {others && others.length > 0 && <>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded }}
        style={styles.button} onPress={() => { setExpanded(!expanded); setLimit(PAGE_SIZE); }}>
        <Ionicons name="book-outline" size={16} color={colors.primaryDark} />
        <Text style={styles.action}>{preferred ? '更多阅读出处' : '阅读出处'}（{others.length}）</Text>
        <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={16} color={colors.primaryDark} />
      </Pressable>
      {expanded && others.slice(0, limit).map(render)}
      {expanded && limit < others.length && <Pressable accessibilityRole="button" style={styles.button}
        onPress={() => setLimit(value => value + PAGE_SIZE)}>
        <Text style={styles.action}>再看 {Math.min(PAGE_SIZE, others.length - limit)} 条出处</Text>
      </Pressable>}
    </>}
  </>;
}

const createStyles = (colors: ThemePalette) => StyleSheet.create({
  excerpt: { paddingTop: spacing.md, borderBottomWidth: 1, borderColor: colors.border },
  marker: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, marginBottom: spacing.xs },
  label: { fontSize: typography.sizes.xs, fontWeight: typography.weights.semibold, color: colors.primaryDark },
  english: { color: colors.foreground, fontSize: typography.sizes.base, lineHeight: 24 },
  highlight: { color: colors.primaryDark, fontWeight: typography.weights.bold },
  translation: { marginTop: spacing.xs, color: colors.mutedForeground, fontSize: typography.sizes.sm, lineHeight: 21 },
  actions: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: spacing.xs },
  source: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', minHeight: 44, gap: spacing.xs },
  title: { flexShrink: 1, color: colors.mutedForeground, fontSize: typography.sizes.xs, lineHeight: 18, textDecorationLine: 'underline' },
  button: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: spacing.xs, alignSelf: 'flex-start' },
  action: { color: colors.primaryDark, fontSize: typography.sizes.sm, fontWeight: typography.weights.semibold },
  error: { flexShrink: 1, color: colors.error, fontSize: typography.sizes.sm, lineHeight: 21, paddingVertical: spacing.sm },
});
