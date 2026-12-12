import { useEffect, useMemo, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { paragraphWords, readingAnchorKey, type ReadingAnchor, type ReadingParagraph } from '../../shared/reading-library';
import { getParagraphMarks, makeReadingExample, saveReadingWords, setPreferredReadingExample, setReadingSaved, type BookInfo } from '../lib/reading-library';
import { useThemeStyles } from './AppThemeProvider';
import type { ThemePalette } from '../theme';
import { createReadingCard } from '../lib/reading-card';
import { SentenceWordPanel } from './SentenceWordPanel';
import { storySource } from '../lib/reading-story-preview';
import type { SentencePlayback } from '../lib/sentence-playback';

type Props = {
  account: string; book: BookInfo; anchor: ReadingAnchor; paragraph: ReadingParagraph;
  initialWordOffset?: number; playback?: SentencePlayback;
  lookup: (word:string) => void; onClose: () => void;
};

// Only persistence and book-specific commands belong here. The reader's display
// mode is deliberately absent: the selection always has the complete passage.
export function ReadingSentencePanel({ account, book, anchor, paragraph, initialWordOffset, playback, lookup, onClose }: Props) {
  const styles = useThemeStyles(createStyles);
  const [marks, setMarks] = useState<Map<string,boolean>>();
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [attempt, retry] = useState(0);
  const [back, setBack] = useState<string>();
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const ref = readingAnchorKey(anchor);
  const draft = useRef(false);
  const available = useMemo(() => paragraphWords(paragraph.en), [paragraph.en]);
  const refresh = () => getParagraphMarks(account, anchor);
  useEffect(() => {
    let valid = true;
    void refresh().then(values => { if (valid) setMarks(values); })
      .catch(err => { if (valid) setError(String(err)); });
    return () => { valid = false; };
  }, [account, ref, attempt]);
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(''), 1600);
    return () => clearTimeout(timer);
  }, [message]);
  const edit = (value: string | undefined) => {
    if (lock.current) return;
    setBack(value);
    setError('');
    setMessage('');
    draft.current = value !== undefined;
  };
  const run = async (action:()=>Promise<string>, card = false) => {
    if (lock.current || draft.current !== card || !marks) return;
    lock.current = true;
    setBusy(true); setMessage(''); setError('');
    try {
      const text = await action();
      // Saving a card does not change bookmarks. A separate read failure must
      // never cause a committed card to appear unsaved.
      if (card) { draft.current = false; setBack(undefined); }
      else {
        try { setMarks(await refresh()); }
        catch (err) {
          setMarks(undefined);
          throw new Error('已保存，重新读取收藏状态失败。' + String(err));
        }
      }
      setMessage(text);
    } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
    finally { setBusy(false); lock.current = false; }
  };
  const toggle = (key:string) => run(async () => {
    const value = !marks?.has(key);
    await setReadingSaved(account, makeReadingExample(book,anchor,paragraph,key), value);
    return value ? '已存入我的摘录' : '已取消收藏';
  });
  const action = (label:string, onPress:()=>void, active = false) =>
    <Pressable accessibilityRole="button" disabled={busy} onPress={onPress} style={[styles.action, active && styles.active]}>
      <Text style={styles.label}>{label}</Text>
    </Pressable>;
  const footer = (word: string | null, definition?: string | null) => {
    if (!marks || !word || !available.has(word)) return null;
    const matching = word;
    return back !== undefined ? <View style={styles.row}>
      <TextInput multiline editable={!busy} value={back} onChangeText={edit} style={styles.input} placeholder="填写或修改释义" accessibilityLabel="词卡背面" />
      {action(busy ? '保存中…' : '保存卡片', () => void run(async () => {
        const status = await createReadingCard(account, {
          word:matching, definition:back, example:paragraph.en, translation:paragraph.zh, anchor,
          source:[...new Set([book.title,book.chapters.find(c=>c.id===anchor.chapterId)?.title])].filter(Boolean).join(' · '),
        });
        if (status === 'existing') throw new Error('此原句已制卡，本次释义未保存。可复制草稿后取消制卡。');
        return '已加入个人牌组「阅读生词」';
      }, true), true)}
      {action('取消制卡', () => edit(undefined))}
    </View> : <View style={styles.row}>
      {action(marks.get(matching) ? '取消主例句' : '设为主例句', () => void run(async () => {
        const value = !marks.get(matching);
        await setPreferredReadingExample(account, makeReadingExample(book,anchor,paragraph,matching),value);
        return value ? '已收藏为 ' + matching + ' 的主例句' : '已取消指定，保留摘录';
      }), marks.get(matching))}
      {Platform.OS === 'web' && action('制卡', () => edit(definition ?? ''))}
      {action('查出处', () => lookup(matching))}
    </View>;
  };
  return <SentenceWordPanel definitions={book.glossary} onClose={onClose} sentence={{
    en: paragraph.en, zh: paragraph.zh ?? '', playback, initialWordOffset,
    local: {
      marks, busy, editing: back !== undefined, blocked: () => lock.current || draft.current,
      canMark: key => available.has(key), toggle, footer, message,
      publicSource: storySource(anchor, paragraph),
      saveWords: words => run(async () => {
        await saveReadingWords(account, makeReadingExample(book,anchor,paragraph), words);
        return '所选词已保存到本机';
      }),
      notice: error ? <View style={styles.row}>
        <Text accessibilityRole="alert" style={styles.error}>{error}</Text>
        {!marks && action('重试读取', () => { setError(''); retry(n=>n+1); })}
      </View> : null,
    },
  }} />;
}
const createStyles = (colors: ThemePalette) => StyleSheet.create({
  row: { flexShrink:1, flexDirection:'row', justifyContent:'flex-start', flexWrap:'wrap', alignItems:'center', gap:4 },
  action: { minHeight:42, paddingHorizontal:6, justifyContent:'center', borderRadius:10 },
  active: { backgroundColor:colors.primarySoft },
  label: { color:colors.primaryDark, fontSize:14, fontWeight:'600' },
  input: { flexGrow:1, flexBasis:150, maxHeight:94, padding:9, backgroundColor:colors.background, color:colors.foreground, borderRadius:10 },
  error: { color:colors.error, flexShrink:1 },
});
