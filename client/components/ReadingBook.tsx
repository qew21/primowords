import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Linking, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import { readingAnchorKey, readingSourceUrl, type ReadingAnchor, type ReadingChapter } from '../../shared/reading-library';
import { vocabularyLookupTokens } from '../../shared/study-word-forms.js';
import { readChapter, setReadingPosition, type BookInfo } from '../lib/reading-library';
import { paragraphDisplay, readingLanguages, type ReadingLanguage } from '../lib/reading-language';
import { clipUri } from '../lib/reading-audio';
import { useReadingNarration } from '../hooks/useReadingNarration';
import { readReadingPlan, type PlanMarks } from '../lib/reading-plan';
import { sentenceParts } from '../lib/sentence-tools';
import { useAppTheme, useThemeStyles } from './AppThemeProvider';
import { SelectionOption, SelectionSheet } from './SelectionSheet';
import { ReaderControlIcon } from './ReaderControlIcon';
import { ReadingActions } from './ReadingActions';
import { ReadingCredit } from './ReadingStoryPreview';
import { SentenceWordPanel } from './SentenceWordPanel';
import type { ThemePalette } from '../theme';

type Props = {
  account:string; book:BookInfo; initial:ReadingAnchor; highlight:string; resume:boolean;
  onBack:()=>void; onPlan:()=>void; onLookup:(word:string)=>void;
};
const pageSize = 8;
type Page = { chapter:ReadingChapter; plan:PlanMarks };
type Selection = { paragraphIndex:number; offset?:number };

export function ReadingBook({ account, book, initial, highlight, resume, onBack, onPlan, onLookup }: Props) {
  const { colors } = useAppTheme();
  const s = useThemeStyles(styles);
  const [anchor, setAnchor] = useState(initial);
  const [savePosition, allowSave] = useState(resume);
  const [page, setPage] = useState<Page>();
  const restoreParagraph = useRef<number | null>(initial.paragraphIndex % pageSize ? initial.paragraphIndex : null);
  const followOffset = useRef<number | null>(null);
  const [visible, setVisible] = useState(initial.paragraphIndex);
  const positions = useRef(new Map<number,number>());
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [retry, setRetry] = useState(0);
  const [picker, showPicker] = useState(false);
  const [selection, setSelection] = useState<Selection>();
  const longPressed = useRef(false);
  const [language, setLanguage] = useState<ReadingLanguage>('both');
  const scroll = useRef<ScrollView>(null);
  const infoIndex = book.chapters.findIndex(c => c.id === anchor.chapterId);
  const info = book.chapters[infoIndex];
  const start = Math.floor(anchor.paragraphIndex / pageSize) * pageSize;
  const end = Math.min(start + pageSize, info?.count ?? 0);
  const selected = selection && page?.chapter.paragraphs[selection.paragraphIndex];
  const key = readingAnchorKey(anchor);
  const chapterId = anchor.chapterId;
  const audio = useReadingNarration(book.id, book.revision, chapterId);
  const playing = audio.state?.position;
  const follow = useCallback((index: number, y: number) => {
    const offset = index === start ? 0 : Math.max(0, y - 16);
    followOffset.current = offset;
    setVisible(index);
    scroll.current?.scrollTo({ y: offset, animated: false });
  }, [start]);
  useEffect(() => {
    if (playing === undefined || !audio.active) return;
    const y = positions.current.get(playing);
    if (y !== undefined) follow(playing, y);
  }, [playing, audio.active, follow]);
  const activeChapter = useRef<ReadingChapter | undefined>(undefined);
  const lastPosition = useRef<string>('');
  const pendingPosition = useRef<(() => void) | undefined>(undefined);
  const focused = useRef(false);

  useFocusEffect(useCallback(() => {
    let active = true;
    setError('');
    const chapter = activeChapter.current?.id === chapterId ? activeChapter.current
      : readChapter(account,book,{ materialId:book.id, revision:book.revision, chapterId, paragraphIndex:0 });
    void Promise.all([chapter, readReadingPlan(account,book)]).then(([current, plan]) => {
      if (!active) return;
      activeChapter.current = current;
      setPage({chapter:current,plan});
    }).catch(err => { if (active) setError(String(err)); });
    return () => { active = false; };
  }, [account, book, chapterId, retry]));

  useEffect(() => { setStatus(''); }, [key]);
  // Flush only on actual blur. Replacing a scroll timer or reopening the plan
  // must not save an old paragraph over a newer, explicitly visited location.
  useFocusEffect(useCallback(() => {
    focused.current = true;
    return () => {
      focused.current = false;
      pendingPosition.current?.();
    };
  }, []));
  useFocusEffect(useCallback(() => {
    if (!savePosition || page?.chapter.id !== chapterId || visible >= page.chapter.paragraphs.length) return;
    const position = { ...anchor, paragraphIndex:visible };
    const id = readingAnchorKey(position);
    if (lastPosition.current === id) return;
    const commit = () => {
      if (pendingPosition.current !== commit) return;
      pendingPosition.current = undefined;
      lastPosition.current = id;
      void setReadingPosition(account,book,position).catch(err => {
        if (lastPosition.current === id) lastPosition.current = '';
        const message = '续读位置保存失败，请重试。' + String(err);
        if (focused.current) setError(message);
        else console.error(message);
      });
    };
    pendingPosition.current = commit;
    const timer = setTimeout(commit, 500);
    return () => { clearTimeout(timer); };
  }, [account, anchor, book, chapterId, page, savePosition, visible, retry]));

  function move(index:number, pos:number) {
    audio.stop();
    allowSave(true);
    restoreParagraph.current = null;
    followOffset.current = null;
    if (index === infoIndex && pos === anchor.paragraphIndex) scroll.current?.scrollTo({y:0, animated:false});
    else positions.current.clear();
    setVisible(pos);
    setSelection(undefined);
    setAnchor({ materialId:book.id, revision:book.revision, chapterId:book.chapters[index].id, paragraphIndex:pos });
  }
  const previous = start > 0 || infoIndex > 0;
  const next = (info && end < info.count) || infoIndex < book.chapters.length - 1;
  const bilingual = page?.chapter.paragraphs.some(p => !!p.en && !!p.zh);
  const mixed = bilingual && page?.chapter.paragraphs.some(p => !p.en || !p.zh);
  const displayLanguage = bilingual ? language : 'both';
  const spoken = displayLanguage === 'zh' ? 'zh' : 'en';
  const speakFrom = playing ?? visible;
  const canSelectWords = page?.chapter.paragraphs.some(p => p.en && (!p.zh || displayLanguage !== 'zh'));
  const openParagraph = (paragraphIndex: number, offset?: number) => {
    audio.stop();
    // The click dispatched on release must not override an active long press.
    setSelection(current => current ?? { paragraphIndex, offset });
  };
  const chooseLanguage = (next: ReadingLanguage) => {
    if (next === language) return;
    audio.stop();
    setVisible(speakFrom);
    followOffset.current = null;
    restoreParagraph.current = speakFrom > start ? speakFrom : null;
    positions.current.clear();
    setLanguage(next);
  };
  const disabled = !info || anchor.paragraphIndex >= info.count;
  return <View style={s.root}>
    <View style={s.bar}>
      <Pressable accessibilityRole="button" accessibilityLabel="返回上一页" onPress={onBack} style={s.icon}>
        <ReaderControlIcon kind="back" color={colors.foreground} />
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel="打开章节目录" onPress={() => { audio.stop(); showPicker(true); }} style={s.chapter}>
        <Text numberOfLines={1} style={s.title}>{book.chapters.length === 1 ? '阅读目录' : info?.title ?? book.title}</Text>
        <Ionicons name="chevron-down" color={colors.mutedForeground} size={16} />
      </Pressable>
      <Pressable accessibilityRole="button" onPress={onPlan} style={s.button}><Text style={s.action}>词表</Text></Pressable>
    </View>
    {disabled || !!error ? <View style={s.notice}>
      <Text accessibilityRole="alert" style={s.error}>{error || '原文位置无效，请从书架重新打开。'}</Text>
      {disabled ? <Pressable onPress={()=>move(0,0)}><Text style={s.action}>从头阅读</Text></Pressable>
        : <Pressable onPress={()=>{ activeChapter.current=undefined; setRetry(n=>n+1); }}><Text style={s.action}>重试</Text></Pressable>}
    </View> : !page || page.chapter.id !== chapterId ? <ActivityIndicator style={s.root} color={colors.primary}/>
      : <ScrollView key={key + displayLanguage} ref={scroll} contentContainerStyle={s.article} keyboardShouldPersistTaps="handled"
          scrollEventThrottle={120} onScroll={({nativeEvent:event})=>{
            const top = event.contentOffset.y;
            if (!focused.current || restoreParagraph.current !== null || !positions.current.size || top < 0 || !event.layoutMeasurement.height) return;
            // Short translations can clamp several paragraphs to the same scroll
            // offset. Keep the requested paragraph until the reader scrolls away.
            if (followOffset.current !== null) {
              const max = Math.max(0, event.contentSize.height - event.layoutMeasurement.height);
              if (Math.abs(top - Math.min(max, followOffset.current)) < 2) return;
              followOffset.current = null;
            }
            let current = start;
            for (const [pos,y] of positions.current) if (y <= top + 48) current = Math.max(current,pos);
            if (top > 0 && top + event.layoutMeasurement.height >= event.contentSize.height - 2) current = end - 1;
            setVisible(current);
          }}>
        {book.credit ? <ReadingCredit book={book} voice={audio.voice} /> :
          <Text style={s.kicker}>{book.author}{book.license ? '   /   ' + book.license : ''}</Text>}
        <Text selectable style={s.heading}>{info.title}</Text>
        {info.title !== book.title && <Text style={s.kicker}>{book.title}</Text>}
        {!!info.url && <Pressable accessibilityRole="link" style={s.button} onPress={async () => {
          try { await Linking.openURL(readingSourceUrl(info.url!)); }
          catch (err) { setStatus('无法打开收藏网页，' + String(err)); }
        }}><Text style={s.action}>打开收藏网页 ↗</Text></Pressable>}
        <Text style={s.tip}>{canSelectWords ? '点英文单词查义，长按段落选词或收藏' : '长按段落可收藏原文'}
          {mixed && displayLanguage !== 'both' ? '。没有对照的段落保留原文。' : ''}</Text>
        {!!status && <Text accessibilityLiveRegion="polite" style={s.action}>{status}</Text>}
        {page.chapter.paragraphs.slice(start,end).map((p,i) => {
          const paragraphIndex = i + start;
          const display = paragraphDisplay(p, displayLanguage);
          const target = !resume && paragraphIndex === initial.paragraphIndex && chapterId === initial.chapterId;
          let offset = 0;
          return <Pressable key={paragraphIndex} style={[s.paragraph, target && s.target,
            playing === paragraphIndex && !audio.error && s.playing]}
            delayLongPress={350}
            onTouchStart={() => { longPressed.current = false; }}
            onLongPress={() => { longPressed.current = true; openParagraph(paragraphIndex); }}
            onTouchEnd={event => {
              // A browser can dispatch a compatibility click to the newly opened
              // backdrop or a panel button at the original finger position.
              if (longPressed.current) event.preventDefault();
            }}
            accessibilityHint="长按打开选词与收藏面板"
            accessibilityActions={[{ name:'longpress', label:'选词与收藏' }]}
            onAccessibilityAction={({nativeEvent}) => { if (nativeEvent.actionName === 'longpress') openParagraph(paragraphIndex); }}
            onLayout={e=>{
              const y = e.nativeEvent.layout.y;
              positions.current.set(paragraphIndex,y);
              if (restoreParagraph.current === paragraphIndex) {
                restoreParagraph.current = null;
                follow(paragraphIndex, y);
              }
            }}>
            <View style={s.body}>
              {display !== 'zh' && <Text selectable={false} style={s.english}>{sentenceParts(p.en).map((part,k) => {
                const index = offset;
                offset += part.text.length;
                if (!part.word) return part.text;
                const variants: string[] = vocabularyLookupTokens(part.word);
                const match = variants.includes(highlight);
                const study = variants.some(w=>page.plan[w]==='study');
                return <Text key={k} style={match ? s.match : study ? s.study : undefined}
                  onPress={()=>openParagraph(paragraphIndex,index)}>{part.text}</Text>;
              })}</Text>}
              {display !== 'en' && <Text selectable={false} style={display === 'zh' ? s.english : s.chinese}>{p.zh}</Text>}
            </View>
          </Pressable>;
        })}
      </ScrollView>}
    {!disabled && (previous || next) && <View style={[s.bar,s.footer]}>
      <Pressable accessibilityRole="button" disabled={!previous} style={s.button} onPress={()=>start>0
        ? move(infoIndex,Math.max(0,start-pageSize))
        : move(infoIndex-1,Math.floor((book.chapters[infoIndex-1].count-1)/pageSize)*pageSize)}>
        <Text style={previous ? s.action : s.kicker}>{start>0 ? '上一页' : '上一章'}</Text>
      </Pressable>
      <Text style={s.kicker}>第 {infoIndex+1}/{book.chapters.length} 章　{start+1}–{end} / {info.count} 段</Text>
      <Pressable accessibilityRole="button" disabled={!next} style={s.button} onPress={()=>end<info.count
        ? move(infoIndex,end) : move(infoIndex+1,0)}>
        <Text style={next ? s.action : s.kicker}>{next ? (end<info.count ? '下一页' : '下一章') : '已到末尾'}</Text>
      </Pressable>
    </View>}
    {!!audio.error && <Text accessibilityRole="alert" style={[s.tip,s.error]}>{audio.error}</Text>}
    {!disabled && !!bilingual && !error && <View style={s.dock}>
      <View style={s.languages}>
        {readingLanguages.map(({mode, label}) => <Pressable key={mode} accessibilityRole="button"
          accessibilityState={{selected: language === mode}} onPress={() => chooseLanguage(mode)}
          style={[s.segment, language === mode && s.active]}>
          <Text style={[s.language, language === mode && s.selected]}>{label}</Text>
        </Pressable>)}
      </View>
      {audio.voice && <View style={s.transport}>
        <Pressable accessibilityRole="button" accessibilityLabel="播放上一段" style={s.skip}
          disabled={speakFrom <= start} onPress={() => audio.play(spoken, speakFrom - 1, end)}>
          <Ionicons name="play-skip-back" size={16} color={speakFrom <= start ? colors.mutedForeground : colors.primaryDark} />
        </Pressable>
        <Pressable accessibilityRole="button" style={s.play} onPress={() => audio.toggle(spoken, speakFrom, end)}>
          <Ionicons name={audio.active ? 'pause' : 'play'} size={16} color={colors.primaryDark} />
          <Text style={s.action}>{audio.active ? '暂停' : audio.state?.phase === 'paused' ? '继续' : '播放'}{spoken === 'zh' ? '中文' : '英文'}</Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="播放下一段" style={s.skip}
          disabled={speakFrom >= end - 1} onPress={() => audio.play(spoken, speakFrom + 1, end)}>
          <Ionicons name="play-skip-forward" size={16} color={speakFrom >= end - 1 ? colors.mutedForeground : colors.primaryDark} />
        </Pressable>
      </View>}
    </View>}
    {picker && <Modal visible transparent onRequestClose={()=>showPicker(false)}>
      <SelectionSheet title="章节目录" onClose={()=>showPicker(false)}>
        {book.chapters.map((chapter,index)=><SelectionOption key={chapter.id} title={chapter.title}
          detail={chapter.count + ' 段'} selected={chapter.id===chapterId} onPress={()=>{showPicker(false); move(index,0);}} />)}
      </SelectionSheet>
    </Modal>}
    {selection && selected && <SentenceWordPanel title={paragraphDisplay(selected, displayLanguage) === 'zh' ? '收藏原文' : '阅读选词'} definitions={book.glossary} sentence={{
      presentation: paragraphDisplay(selected, displayLanguage),
      playback: audio.voice ? { uri: clipUri(audio.voice, spoken, selection.paragraphIndex) } : undefined,
      en:selected.en, zh:selected.zh ?? '', initialWordOffset:selection.offset,
      localActions:(word, words, definition)=><ReadingActions account={account} book={book}
        anchor={{...anchor,paragraphIndex:selection.paragraphIndex}} paragraph={selected}
        word={word} selected={words} definition={definition} lookup={w=>{setSelection(undefined);onLookup(w);}} />,
    }} onClose={()=>setSelection(undefined)} />}
  </View>;
}

const styles = (c:ThemePalette) => StyleSheet.create({
  root:{ flex:1,backgroundColor:c.surface },
  bar:{ flexDirection:'row', alignItems:'center', paddingHorizontal:8, borderBottomColor:c.border,borderBottomWidth:1,minHeight:54 },
  footer:{ borderTopWidth:1, borderTopColor:c.border,justifyContent:'space-between',borderBottomWidth:0 },
  icon:{ width:40, height:44, justifyContent:'center', alignItems:'center' },
  title:{ flexShrink:1,fontSize:16, color:c.foreground,fontWeight:'600' },
  chapter:{ flex:1, minHeight:44,flexDirection:'row',alignItems:'center',gap:4 },
  button:{ paddingHorizontal:8,minHeight:44,justifyContent:'center' },
  action:{ color:c.primaryDark,fontWeight:'600',fontSize:14 },
  article:{ width:'100%',maxWidth:780,alignSelf:'center',paddingHorizontal:20,paddingTop:28,paddingBottom:48 },
  heading:{ fontSize:25,lineHeight:35,fontWeight:'700',color:c.foreground,marginVertical:10 },
  kicker:{ color:c.mutedForeground,fontSize:13,lineHeight:20 },
  tip:{ color:c.mutedForeground,fontSize:13,lineHeight:22, marginBottom:14 },
  paragraph:{ flexDirection:'row',paddingVertical:14,paddingHorizontal:10,marginHorizontal:-10,
    borderBottomWidth:StyleSheet.hairlineWidth,borderColor:c.border },
  body:{ flex:1,gap:10 }, english:{ fontSize:19,lineHeight:33,color:c.foreground },
  chinese:{ fontSize:16,lineHeight:28,color:c.mutedForeground },
  dock:{ flexDirection:'row', alignItems:'center', justifyContent:'space-between', flexWrap:'wrap',
    borderTopWidth:1, borderTopColor:c.border, paddingHorizontal:12, paddingVertical:8, gap:8 },
  languages:{ flexDirection:'row', backgroundColor:c.muted, borderRadius:12, padding:3 },
  segment:{ minWidth:46, minHeight:38, alignItems:'center', justifyContent:'center', paddingHorizontal:8, borderRadius:9 },
  active:{ backgroundColor:c.surface },
  language:{ fontSize:13, fontWeight:'600', color:c.mutedForeground },
  selected:{ color:c.primaryDark, fontWeight:'700' },
  transport:{ flexDirection:'row', alignItems:'center', gap:2 },
  skip:{ width:38, height:44, alignItems:'center', justifyContent:'center' },
  play:{ flexDirection:'row', alignItems:'center', justifyContent:'center', gap:5,
    backgroundColor:c.primarySoft, minHeight:42, borderRadius:12, paddingHorizontal:10 },
  playing:{ backgroundColor:c.primarySoft, borderRadius:10 },
  match:{ backgroundColor:c.primarySoft,color:c.primaryDark,fontWeight:'700' },
  study:{ color:c.primaryDark,textDecorationLine:'underline',fontWeight:'600' },
  target:{ backgroundColor:c.background,borderRadius:12 },
  notice:{ padding:24,gap:16 }, error:{ color:c.error },
});
