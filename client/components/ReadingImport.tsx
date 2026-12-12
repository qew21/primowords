import { useRef, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import type { IndexedMaterial } from '../../shared/reading-library';
import { finishReadingImport, parseReadingText, type ReadingDraft } from '../lib/reading-material';
import { pickReadingFile } from '../lib/reading-material-file';
import { borderRadius, spacing, surfaceRadius, typography, type ThemePalette } from '../theme';
import { useAppTheme, useThemeStyles } from './AppThemeProvider';
import { ReaderControlIcon } from './ReaderControlIcon';

type Props = { onImport: (value: IndexedMaterial) => Promise<void>; onBack: () => void; onStory: () => void };
type Details = { title: string; author: string };

function listWords(words: string[]) {
  return words.slice(0, 4).join('、') + (words.length > 4 ? ' 等' : '');
}

export function ReadingImport({ onImport, onBack, onStory }: Props) {
  const { colors } = useAppTheme();
  const styles = useThemeStyles(createStyles);
  const [text, setText] = useState('');
  const [details, setDetails] = useState<Details>({ title: '', author: '' });
  const [file, setFile] = useState<{ name: string; draft: ReadingDraft; details: Details } | null>(null);
  const [studyFavorites, setStudyFavorites] = useState(true);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const busy = !!status;
  const saving = useRef(false);
  const metadata = file ? file.details : details;
  const change = (patch: Partial<Details>) => {
    if (file) setFile({ ...file, details: { ...file.details, ...patch } });
    else setDetails({ ...details, ...patch });
    setError('');
  };
  const choose = () => pickReadingFile?.(async (name, pending) => {
    setError('');
    setStatus('正在提取正文…');
    setFile(null);
    try {
      const draft = await pending;
      setStudyFavorites(true);
      setFile({ name, draft, details: { title: draft.title, author: draft.author ?? '' } });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : '文件读取失败，请重新选择。');
    } finally {
      setStatus('');
    }
  });
  const save = async () => {
    if (saving.current || busy) return;
    saving.current = true;
    setStatus('正在整理章节和词汇…');
    setError('');
    try {
      // Yield long enough for the progress message to appear before explicit indexing.
      await new Promise<void>(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));
      const draft = file?.draft ?? parseReadingText(text);
      const title = metadata.title.trim() || (!file ? draft.title : '');
      await onImport(finishReadingImport(draft, title, metadata.author, studyFavorites));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : '导入失败，请检查正文后重试。');
    } finally {
      saving.current = false;
      setStatus('');
    }
  };
  const first = file?.draft.chapters[0].paragraphs[0];
  const favorites = file?.draft.favorites;
  const submitLabel = favorites?.missing.length ? '仅导入含原句的 ' + (favorites.total - favorites.missing.length) + ' 条收藏' : '加入书架';
  return <ScrollView keyboardShouldPersistTaps="handled" style={styles.screen} contentContainerStyle={styles.wrapper}>
    <View style={styles.header}>
      <Pressable accessibilityLabel="返回书架" accessibilityRole="button" onPress={onBack} disabled={busy} style={styles.back}>
        <ReaderControlIcon kind="back" color={colors.foreground} />
      </Pressable>
      <Text style={styles.heading}>导入阅读材料</Text>
    </View>
    {!file && !text && !details.title && !details.author && <Pressable
      accessibilityRole="button" disabled={busy} onPress={onStory} style={[styles.card, styles.story]}>
      <Feather name="book-open" size={22} color={colors.primaryDark} />
      <View style={styles.grow}>
        <Text style={styles.action}>试读双语故事 · Goat, Dog, and Cow</Text>
        <Text style={styles.hint}>Storybooks Canada · {Platform.OS === 'web' ? '双语真人朗读' : '中英对照'}</Text>
      </View>
      <ReaderControlIcon kind="forward" color={colors.primaryDark} />
    </Pressable>}
    <View style={styles.card}>
      {pickReadingFile && <>
        <View style={styles.row}>
          <Pressable accessibilityRole="button" disabled={busy} onPress={choose} style={styles.choose}>
            <Text style={styles.action}>{file ? '更换文件' : '选择文件'}</Text>
          </Pressable>
          {file
            ? <Pressable accessibilityRole="button" disabled={busy} onPress={() => { setFile(null); setError(''); }} style={styles.edit}>
              <Text style={styles.action}>改为粘贴文本</Text>
            </Pressable>
            : <Text style={[styles.hint, styles.grow]}>UTF-8 文本、Markdown 或原语扩展收藏 JSON（6 MB 以内）{'\n'}未加密 EPUB（20 MB 以内，仅文字）</Text>}
        </View>
        {file && first ? <View style={styles.preview}>
          <Text style={styles.label}>{file.name}</Text>
          <Text style={styles.hint}>{file.draft.chapters.length} 章 · {file.draft.chapters.reduce((count, chapter) => count + chapter.paragraphs.length, 0)} 段</Text>
          <Text numberOfLines={3} style={styles.body}>{first.en || first.zh}</Text>
          {!!first.en && !!first.zh && <Text numberOfLines={3} style={styles.hint}>{first.zh}</Text>}
        </View> : null}
        {!!favorites && <View style={styles.notes}>
          <Text style={styles.label}>浏览器收藏 · 共 {favorites.total} 条</Text>
          {!!favorites.missing.length && <Text style={styles.body}>{favorites.missing.length} 条缺少原句，本次不会导入（{listWords(favorites.missing)}）。</Text>}
          {!!favorites.duplicates && <Text style={styles.hint}>同页原句和译文相同的记录已合并，共减少 {favorites.duplicates} 个重复段落。</Text>}
          {favorites.words.length
            ? <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: studyFavorites, disabled: busy }}
                style={styles.check} disabled={busy} onPress={() => setStudyFavorites(value => !value)}>
                <Feather name={studyFavorites ? 'check-square' : 'square'} size={20} color={colors.primary} />
                <Text style={[styles.action, styles.grow]}>将原句中匹配的收藏词标为待学（{favorites.words.length} 个）</Text>
              </Pressable>
            : <Text style={styles.body}>没有与原句完全匹配的收藏词，本次不添加待学词。</Text>}
          {!!favorites.unmatched.length && <Text style={styles.hint}>{favorites.unmatched.length} 条收藏无法匹配到原句中的独立单词（{listWords(favorites.unmatched)}）。这些原句仍会保留。</Text>}
          <Text style={styles.hint}>书架保留原句、译文和出处。若要保留释义或没有原句的词，请在扩展中导出 TSV，再导入「个人牌组」。</Text>
        </View>}
      </>}
      <Text style={styles.label}>标题</Text>
      <TextInput accessibilityLabel="标题" style={styles.field} value={metadata.title} editable={!busy}
        onChangeText={title => change({ title })} placeholder="文章或书名" placeholderTextColor={colors.mutedForeground} />
      <Text style={styles.label}>作者（可选）</Text>
      <TextInput accessibilityLabel="作者" style={styles.field} value={metadata.author} editable={!busy}
        onChangeText={author => change({ author })} placeholder="作者或出处" placeholderTextColor={colors.mutedForeground} />
      {!file && <>
        <Text style={styles.label}>粘贴正文</Text>
        <TextInput accessibilityLabel="粘贴正文" style={[styles.field, styles.editor]} value={text} editable={!busy} multiline
          onChangeText={value => { setText(value); setError(''); }} placeholder="在这里粘贴中文或英文正文…" placeholderTextColor={colors.mutedForeground} />
        <Text style={styles.hint}>每行一段，单独一行写「## 章节名」分章。中英对照请把英文和中文放在同一行，中间用制表符分隔。</Text>
      </>}
      <Text style={styles.hint}>请仅导入有权使用的内容。导入的正文仅保存在本机，请保留原文件。</Text>
      {!!error && <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.error}>{error}</Text>}
      <Pressable accessibilityRole="button" accessibilityState={{ busy, disabled: busy }} disabled={busy} onPress={() => void save()} style={styles.save}>
        {busy && <ActivityIndicator color={colors.primaryForeground} size="small" />}
        <Text style={styles.saveLabel}>{status || submitLabel}</Text>
      </Pressable>
    </View>
  </ScrollView>;
}

const createStyles = (colors: ThemePalette) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  wrapper: { width: '100%', maxWidth: 740, alignSelf: 'center', padding: spacing.lg, paddingBottom: spacing['2xl'], gap: spacing.md },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  back: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center' },
  heading: { fontSize: typography.sizes.xl, fontWeight: '700', color: colors.foreground },
  card: { padding: spacing.lg, gap: spacing.md, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: surfaceRadius.card },
  row: { flexDirection: 'row', gap: spacing.md, alignItems: 'center', flexWrap: 'wrap' },
  grow: { flex: 1, minWidth: 168 },
  story: { flexDirection: 'row', alignItems: 'center', backgroundColor: colors.primarySoft },
  choose: { backgroundColor: colors.primarySoft, borderRadius: borderRadius.md, paddingHorizontal: spacing.lg, justifyContent: 'center', minHeight: 44 },
  edit: { minHeight: 44, justifyContent: 'center' },
  action: { color: colors.primaryDark, fontSize: typography.sizes.sm, fontWeight: '600' },
  preview: { backgroundColor: colors.muted, borderRadius: borderRadius.md, padding: spacing.md, gap: spacing.xs },
  notes: { gap: spacing.sm, paddingBottom: spacing.md, borderBottomWidth: 1, borderColor: colors.border },
  check: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 44 },
  body: { color: colors.foreground, fontSize: typography.sizes.base, lineHeight: 24 },
  label: { color: colors.foreground, fontWeight: '600', fontSize: typography.sizes.sm },
  field: { color: colors.foreground, backgroundColor: colors.background, fontSize: typography.sizes.base, lineHeight: 24, padding: spacing.md, minHeight: 48, borderWidth: 1, borderColor: colors.border, borderRadius: borderRadius.md },
  editor: { height: 184, textAlignVertical: 'top' },
  hint: { color: colors.mutedForeground, fontSize: typography.sizes.sm, lineHeight: 21 },
  error: { color: colors.error, fontSize: typography.sizes.sm, lineHeight: 21 },
  save: { minHeight: 48, borderRadius: borderRadius.md, paddingHorizontal: spacing.lg, gap: spacing.sm, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primary },
  saveLabel: { color: colors.primaryForeground, fontSize: typography.sizes.base, fontWeight: '600' },
});
