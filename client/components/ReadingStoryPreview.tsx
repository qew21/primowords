import { useRef, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import { readingSourceUrl, type IndexedMaterial } from '../../shared/reading-library';
import type { BookInfo } from '../lib/reading-library';
import { storyPreview } from '../lib/reading-story-preview';
import type { Narration } from '../lib/reading-audio';
import { useReadingNarration } from '../hooks/useReadingNarration';
import { useAppTheme, useThemeStyles } from './AppThemeProvider';
import { ReaderControlIcon } from './ReaderControlIcon';
import type { ThemePalette } from '../theme';

type Props = {
  added: boolean;
  onBack: () => void;
  onRead: (item: IndexedMaterial) => Promise<void>;
};

export function ReadingCredit({ book, voice }: { book: BookInfo | IndexedMaterial['material']; voice: Narration | null }) {
  const s = useThemeStyles(styles);
  const [error, setError] = useState('');
  if (!book.credit) return null;
  const open = async (url: string | undefined) => {
    setError('');
    try {
      if (!url) throw new Error('缺少来源网址，请检查原文信息。');
      await Linking.openURL(readingSourceUrl(url));
    } catch (err) { setError('打开链接失败，请重试。' + String(err)); }
  };
  return <View>
    <Text style={s.note}>{book.author} 著　{book.credit.translator} 译</Text>
    <View style={s.links}>
      <Pressable accessibilityRole="link" onPress={() => void open(book.url)} style={s.link}>
        <Text style={s.linkText}>{book.credit.publisher} ↗</Text>
      </Pressable>
      <Pressable accessibilityRole="link" onPress={() => void open(book.credit?.licenseUrl)} style={s.link}>
        <Text style={s.linkText}>{book.license} ↗</Text>
      </Pressable>
    </View>
    {voice && <View style={s.links}>
      <Pressable accessibilityRole="link" onPress={() => void open(voice.en.source)} style={s.link}>
        <Text style={s.linkText}>英文朗读 {voice.en.narrator} ↗</Text>
      </Pressable>
      <Pressable accessibilityRole="link" onPress={() => void open(voice.zh.source)} style={s.link}>
        <Text style={s.linkText}>中文朗读 {voice.zh.narrator} ↗</Text>
      </Pressable>
    </View>}
    {!!error && <Text accessibilityRole="alert" style={s.error}>{error}</Text>}
  </View>;
}

export function ReadingStoryPreview({ added, onBack, onRead }: Props) {
  const s = useThemeStyles(styles);
  const { colors } = useAppTheme();
  const { indexed, words, count, level } = storyPreview;
  const { material, index } = indexed;
  const paragraphs = material.chapters[0].paragraphs;
  const [title, subtitle] = material.title.split(' · ');
  const [selected, setSelected] = useState(words);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const lock = useRef(false);
  const position = index.change[0][1];
  const passage = paragraphs[position];
  const audio = useReadingNarration(material.id, material.revision, material.chapters[0].id);
  const read = async () => {
    if (lock.current) return;
    setBusy(true);
    lock.current = true;
    audio.stop();
    setError('');
    try {
      await onRead(selected.length && !added ? { ...indexed, readingWords: selected } : indexed);
    } catch (err) {
      setError(err instanceof Error ? err.message : '导入失败，请重试。');
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  return <ScrollView style={s.screen} contentContainerStyle={s.wrapper}>
    <View style={s.nav}>
      <Pressable accessibilityRole="button" accessibilityLabel="返回" onPress={onBack} disabled={busy} style={s.back}>
        <ReaderControlIcon kind="back" color={colors.foreground} />
      </Pressable>
      <Text style={s.heading}>导入预览</Text>
    </View>
    <View style={s.paper}>
      <View style={s.intro}>
        <View style={s.brand}>
          <Feather name="book-open" size={18} color={colors.primaryDark} />
          <Text style={s.label}>Storybooks Canada</Text>
        </View>
        <Text accessibilityRole="header" style={s.title}>{title}</Text>
        <Text style={s.subtitle}>{subtitle}</Text>
        <Text style={s.details}>Level {level}　·　中英对照　·　{paragraphs.length} 段　·　{count} 词</Text>
      </View>
      <View style={s.content}>
        <Text style={s.label}>片段试读</Text>
        <Text style={s.english}>{passage.en.split(/(\bchange\b)/i).map((part, i) =>
          i % 2 ? <Text key={i} style={s.highlight}>{part}</Text> : part)}</Text>
        <Text style={s.chinese}>{passage.zh}</Text>
        {audio.voice && <View style={s.pills}>
          {(['en','zh'] as const).map(language => {
            const playing = audio.active && audio.state?.language === language;
            return <Pressable key={language} style={[s.pill, playing && s.checked]} accessibilityRole="button"
              disabled={busy} onPress={() => audio.toggle(language, position, position + 1)}>
              <Feather name={playing ? 'pause' : 'volume-2'} size={16} color={colors.primaryDark} />
              <Text style={s.label}>{playing ? '暂停' : '试听'}{language === 'en' ? '英文' : '中文'}原声</Text>
            </Pressable>;
          })}
        </View>}
        {!!audio.error && <Text accessibilityRole="alert" style={s.error}>{audio.error}</Text>}
        {!added && <View style={s.selection}>
          <Text style={s.headingSmall}>加入本篇待学词</Text>
          <View style={s.pills}>
            {words.map(word => {
              const checked = selected.includes(word);
              return <Pressable key={word} accessibilityRole="checkbox" accessibilityLabel={word}
                accessibilityState={{ checked }} disabled={busy} style={[s.pill, checked && s.checked]}
                onPress={() => setSelected(old => old.includes(word) ? old.filter(w => w !== word) : [...old, word])}>
                <Feather name={checked ? 'check' : 'plus'} size={16} color={checked ? colors.primaryDark : colors.mutedForeground} />
                <Text style={checked ? s.label : s.note}>{word} {material.glossary?.[word]}</Text>
              </Pressable>;
            })}
          </View>
        </View>}
        {!!error && <Text accessibilityRole="alert" style={s.error}>{error}</Text>}
        <Pressable accessibilityRole="button" disabled={busy} accessibilityState={{ busy }}
          onPress={() => void read()} style={({ pressed }) => [s.submit, pressed && { opacity: 0.85 }]}>
          {busy ? <ActivityIndicator color={colors.primaryForeground} /> : <Feather name={added ? 'book-open' : 'plus'} color={colors.primaryForeground} size={18} />}
          <Text style={s.submitLabel}>{busy ? '正在打开…' : added ? '继续阅读' : '加入书架并阅读'}</Text>
        </Pressable>
        <Text style={[s.note, s.summary]}>{added ? '已在本机书架，保留上次阅读位置。' : selected.length
          ? '仅保存在当前浏览器，正文将标出 ' + selected.length + ' 个待学词。'
          : '只导入文章，稍后可以在词表中选择待学词。'}</Text>
      </View>
    </View>
    <View style={s.source}><ReadingCredit book={material} voice={audio.voice} /></View>
  </ScrollView>;
}

const styles = (c: ThemePalette) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: c.background },
  wrapper: { width: '100%', maxWidth: 690, alignSelf: 'center', paddingHorizontal: 16, paddingBottom: 24 },
  nav: { flexDirection: 'row', alignItems: 'center', minHeight: 62 },
  back: { width: 38, height: 44, justifyContent: 'center', alignItems: 'center' },
  heading: { color: c.foreground, fontWeight: '700', fontSize: 20 },
  paper: { borderWidth: 1, borderColor: c.border, borderRadius: 22, backgroundColor: c.surface, overflow: 'hidden' },
  intro: { backgroundColor: c.primarySoft, padding: 22 },
  brand: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  label: { color: c.primaryDark, fontSize: 14, fontWeight: '600' },
  title: { fontSize: 27, color: c.foreground, fontWeight: '700', marginTop: 14 },
  subtitle: { fontSize: 18, lineHeight: 27, color: c.foreground, marginTop: 4 },
  details: { fontSize: 13, lineHeight: 20, color: c.primaryDark, marginTop: 12 },
  content: { padding: 20, gap: 10 },
  english: { fontSize: 19, lineHeight: 29, color: c.foreground },
  highlight: { color: c.primaryDark, fontWeight: '700', backgroundColor: c.primarySoft },
  chinese: { fontSize: 16, lineHeight: 25, color: c.mutedForeground },
  selection: { borderTopWidth: 1, borderColor: c.border, marginTop: 8, paddingTop: 16, marginBottom: 8, gap: 10 },
  headingSmall: { fontSize: 16, fontWeight: '600', color: c.foreground },
  pills: { flexWrap: 'wrap', flexDirection: 'row', gap: 8 },
  pill: { borderColor: c.border, borderWidth: 1, borderRadius: 12, paddingHorizontal: 10, minHeight: 42, flexDirection: 'row', gap: 5, alignItems: 'center' },
  checked: { borderColor: c.primary, backgroundColor: c.primarySoft },
  submit: { minHeight: 50, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 6, backgroundColor: c.primary, borderRadius: 14 },
  submitLabel: { fontSize: 16, fontWeight: '700', color: c.primaryForeground },
  summary: { textAlign: 'center' },
  note: { color: c.mutedForeground, fontSize: 13, lineHeight: 21 },
  source: { paddingHorizontal: 8, marginTop: 16 },
  links: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 14 },
  link: { justifyContent: 'center', minHeight: 40 },
  linkText: { color: c.primaryDark, fontWeight: '500', fontSize: 13 },
  error: { color: c.error, fontSize: 15 },
});
