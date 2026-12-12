import { useContext, useEffect, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { paragraphWords, readingAnchorKey, type ReadingAnchor, type ReadingParagraph } from '../../shared/reading-library';
import { getParagraphMarks, makeReadingExample, saveReadingWords, setPreferredReadingExample, setReadingSaved, type BookInfo } from '../lib/reading-library';
import { useThemeStyles } from './AppThemeProvider';
import type { ThemePalette } from '../theme';
import { createReadingCard } from '../lib/reading-card';
import { LocalActionStatus } from './SentenceWordPanel';

type Props = {
  account: string; book: BookInfo; anchor: ReadingAnchor; paragraph: ReadingParagraph;
  word: string | null; selected: string[]; definition?: string | null; lookup: (word:string) => void;
};

export function ReadingActions({ account, book, anchor, paragraph, word, selected, definition, lookup }: Props) {
  const styles = useThemeStyles(createStyles);
  const report = useContext(LocalActionStatus);
  const [marks, setMarks] = useState<Map<string,boolean>>();
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [attempt, retry] = useState(0);
  const [back, setBack] = useState<string>();
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const ref = readingAnchorKey(anchor);
  const available = paragraphWords(paragraph.en);
  const matching = word && available.has(word) ? word : null;
  const batch = [...new Set(selected.filter(w => available.has(w)))];
  const refresh = () => getParagraphMarks(account, anchor);
  useEffect(() => {
    let valid = true;
    void refresh().then(values => { if (valid) setMarks(values); })
      .catch(err => { if (valid) setError(String(err)); });
    return () => { valid = false; };
  }, [account, ref, attempt]);
  useEffect(() => { setMessage(''); }, [word]);
  const edit = (value: string | undefined) => {
    if (lock.current) return;
    setBack(value);
    setError('');
    setMessage('');
    report?.(value === undefined ? 'idle' : 'editing');
  };
  const run = async (action:()=>Promise<string>, card = false) => {
    if (lock.current) return;
    lock.current = true;
    report?.('saving');
    setBusy(true); setMessage(''); setError('');
    let keepDraft = card;
    try {
      const text = await action();
      // Saving a card does not change bookmarks. A separate read failure must
      // never cause a committed card to appear unsaved.
      if (card) { keepDraft = false; setBack(undefined); }
      else setMarks(await refresh());
      setMessage(text);
    } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
    finally { setBusy(false); lock.current = false; report?.(keepDraft ? 'editing' : 'idle'); }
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
  return <View style={styles.root}>
    {!!error && <View style={styles.row}>
      <Text accessibilityRole="alert" style={styles.error}>{error}</Text>
      {back === undefined && action('重试读取', () => { setError(''); retry(n=>n+1); })}
    </View>}
    {marks && (back !== undefined && matching ? <View style={styles.row}>
      <TextInput multiline editable={!busy} value={back} onChangeText={edit} style={styles.input} placeholder="填写或修改释义" accessibilityLabel="词卡背面" />
      {action(busy ? '保存中…' : '保存卡片', () => void run(async () => {
        const status = await createReadingCard(account, {
          word:matching, definition:back, example:paragraph.en, translation:paragraph.zh, sourceId:ref,
          source:[...new Set([book.title,book.chapters.find(c=>c.id===anchor.chapterId)?.title])].filter(Boolean).join(' · '),
        });
        if (status === 'existing') throw new Error('此原句已制卡，本次释义未保存。可复制草稿后取消制卡。');
        return '已加入个人牌组「阅读生词」';
      }, true), true)}
      {action('取消制卡', () => edit(undefined))}
    </View> : <View style={styles.row}>
      {matching && action(marks.has(matching) ? '已收藏词' : '收藏词', () => void toggle(matching), marks.has(matching))}
      {matching && action(marks.get(matching) ? '取消主例句' : '设为主例句', () => void run(async () => {
        const value = !marks.get(matching);
        await setPreferredReadingExample(account, makeReadingExample(book,anchor,paragraph,matching),value);
        return value ? '已收藏为 ' + matching + ' 的主例句' : '已取消指定，保留摘录';
      }), marks.get(matching))}
      {matching && Platform.OS === 'web' && action('制卡', () => edit(definition ?? ''))}
      {matching && action('查出处', () => lookup(matching))}
      {batch.length > 1 && action('分别收藏 ' + batch.length + ' 个词', () => void run(async () => {
        await saveReadingWords(account, makeReadingExample(book,anchor,paragraph), batch);
        return '所选词已保存到本机';
      }))}
      {action(marks.has('') ? '已摘录原文' : '摘录原文', () => void toggle(''), marks.has(''))}
    </View>)}
    {!!message && <Text accessibilityLiveRegion="polite" style={styles.label}>{message}</Text>}
  </View>;
}
const createStyles = (colors: ThemePalette) => StyleSheet.create({
  root: { flex:1, gap:4 }, row: { flexDirection:'row', justifyContent:'space-evenly', flexWrap:'wrap', alignItems:'center', gap:4 },
  action: { minHeight:42, paddingHorizontal:6, justifyContent:'center', borderRadius:10 },
  active: { backgroundColor:colors.primarySoft },
  label: { color:colors.primaryDark, fontSize:14, fontWeight:'600' },
  input: { flexGrow:1, flexBasis:150, maxHeight:94, padding:9, backgroundColor:colors.background, color:colors.foreground, borderRadius:10 },
  error: { color:colors.error, flexShrink:1 },
});
