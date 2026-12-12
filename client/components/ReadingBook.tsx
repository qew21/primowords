import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Linking, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { desktopShortcut, useDesktopWeb } from '../lib/web-desktop';
import { playbackFollowOffset, PLAYBACK_FOLLOW_TOLERANCE } from '../lib/playback-follow';
import { DEFAULT_QUEST_READER_FONT_SIZE, getQuestReaderFontSize, subscribeQuestReaderFontSize, type QuestReaderFontSize } from '../lib/quest-font-size';
import { getQuestReaderTextMetrics } from '../lib/quest-reader';
import { readReaderLanguagePreference, saveReaderLanguagePreference, voiceReaderDisplayLanguage } from '../lib/reader-language';
import { QUEST_AUDIO_RATES } from '../lib/reader-playback-rate';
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
import { DialoguePlaybackButton } from './DialoguePlaybackButton';
import { PlaybackFollowButton } from './PlaybackFollowButton';
import { ReaderAudioPlayer, ReaderDockButton, ReaderHeader, ReaderPlaybackDock, ReaderPlayButton, ReaderSpeedModal } from './ReaderPlaybackControls';
import { ReadingSentencePanel } from './ReadingSentencePanel';
import { ReadingCredit } from './ReadingStoryPreview';
import { spacing, surfaceRadius, type ThemePalette } from '../theme';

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
  const desktop = useDesktopWeb();
  const insets = useSafeAreaInsets();
  const [fontSize, setFontSize] = useState<QuestReaderFontSize>(DEFAULT_QUEST_READER_FONT_SIZE);
  const metrics = getQuestReaderTextMetrics(fontSize);
  const originalText = { color: colors.foreground, fontSize, lineHeight: metrics.primaryLineHeight };
  const translationText = { color: colors.mutedForeground, fontSize: metrics.translationFontSize, lineHeight: metrics.translationLineHeight };
  const [speedOpen, showSpeed] = useState(false);
  const [followPaused, pauseFollow] = useState(false);
  const resumeAfterLookup = useRef(false);
  const languageRevision = useRef(0);
  const [preferenceError, setPreferenceError] = useState('');
  const [anchor, setAnchor] = useState(initial);
  const [savePosition, allowSave] = useState(resume);
  const [page, setPage] = useState<Page>();
  const restoreParagraph = useRef<number | null>(initial.paragraphIndex % pageSize ? initial.paragraphIndex : null);
  const followOffset = useRef<number | null>(null);
  const [visible, setVisible] = useState(initial.paragraphIndex);
  const positions = useRef(new Map<number,{y:number; height:number}>());
  const [viewportHeight, setViewportHeight] = useState(0);
  const [contentHeight, setContentHeight] = useState(0);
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
  const continuous = !!audio.state && !audio.state.single && audio.state.phase !== 'error';
  const follow = useCallback((index: number, forPlayback: boolean) => {
    const row = positions.current.get(index);
    if (!row) return;
    const offset = forPlayback
      ? playbackFollowOffset({ offset: 0, rowTop: row.y, rowHeight: row.height, viewportHeight, contentHeight })
      : index === start ? 0 : Math.max(0, row.y - 16);
    if (offset === null) return;
    followOffset.current = offset;
    setVisible(index);
    scroll.current?.scrollTo({ y: offset, animated: false });
  }, [start, viewportHeight, contentHeight]);
  useEffect(() => {
    if (playing !== undefined && audio.active && !followPaused) follow(playing, true);
  }, [playing, audio.active, followPaused, follow]);
  useEffect(() => {
    if (playing === undefined) pauseFollow(false);
  }, [playing]);
  const activeChapter = useRef<ReadingChapter | undefined>(undefined);
  const lastPosition = useRef<string>('');
  const pendingPosition = useRef<(() => void) | undefined>(undefined);
  const focused = useRef(false);

  useEffect(() => {
    let active = true;
    const revision = languageRevision.current;
    void readReaderLanguagePreference().then(value => {
      if (!active || value === null || revision !== languageRevision.current) return;
      const next = voiceReaderDisplayLanguage(value, 'en-US', false);
      if (next === 'zh' || next === 'en' || next === 'both') setLanguage(next);
    }).catch(err => { if (active && revision === languageRevision.current) setPreferenceError(String(err)); });
    void getQuestReaderFontSize().then(size => { if (active) setFontSize(size); });
    const unsubscribe = subscribeQuestReaderFontSize(setFontSize);
    return () => { active = false; unsubscribe(); };
  }, []);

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
      resumeAfterLookup.current = false;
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
  const ready = !!info && anchor.paragraphIndex < info.count && page?.chapter.id === chapterId && !error;
  const canSelectWords = page?.chapter.paragraphs.some(p => p.en && (!p.zh || displayLanguage !== 'zh'));
  const openParagraph = (paragraphIndex: number, offset?: number) => {
    if (selection) return;
    if (audio.active) {
      resumeAfterLookup.current = true;
      audio.toggle(spoken, speakFrom, end);
    }
    // The click dispatched on release must not override an active long press.
    setSelection(current => current ?? { paragraphIndex, offset });
  };
  const closeSelection = () => {
    setSelection(undefined);
    if (resumeAfterLookup.current && focused.current && audio.state?.phase === 'paused') {
      audio.toggle(spoken, speakFrom, end);
    }
    resumeAfterLookup.current = false;
  };
  const chooseLanguage = (next: ReadingLanguage) => {
    const revision = ++languageRevision.current;
    setPreferenceError('');
    void saveReaderLanguagePreference(next).catch(err => {
      if (revision === languageRevision.current) setPreferenceError('阅读语言未保存，请重新选择。' + String(err));
    });
    if (next === language) return;
    audio.changeVoice(next === 'zh' ? 'zh' : 'en');
    const location = followPaused ? visible : speakFrom;
    setVisible(location);
    followOffset.current = null;
    restoreParagraph.current = location > start ? location : null;
    positions.current.clear();
    setLanguage(next);
  };
  const playFrom = (index: number) => {
    pauseFollow(false);
    audio.play(spoken, index, end);
  };
  const togglePlayback = () => {
    if (!continuous) playFrom(speakFrom);
    else audio.toggle(spoken, speakFrom, end);
  };
  useEffect(() => {
    if (!desktop || !ready || !audio.voice || selection || picker || speedOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (!focused.current || desktopShortcut(event, ['play']) !== 'play') return;
      event.preventDefault();
      togglePlayback();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [desktop, ready, audio.voice, selection, picker, speedOpen, togglePlayback]);
  const disabled = !info || anchor.paragraphIndex >= info.count;
  const [originalTitle, translatedTitle] = book.credit ? book.title.split(' · ') : [book.title];
  const title = displayLanguage === 'zh' && translatedTitle ? translatedTitle : originalTitle;
  const subtitle = displayLanguage === 'both' && translatedTitle ? translatedTitle : book.author;
  return <View style={s.root}>
    <ReaderHeader onBack={onBack} backLabel="返回上一页" title={title}
      meta={[info?.title !== book.title ? info?.title : subtitle, info && info.count + ' 段', audio.voice && '♪'].filter(Boolean).join(' · ')}>
      {ready && audio.voice && !continuous && <ReaderPlayButton label="播放" accessibilityLabel="开始连续播放" onPress={togglePlayback} />}
    </ReaderHeader>
    {disabled || !!error ? <View style={s.notice}>
      <Text accessibilityRole="alert" style={s.error}>{error || '原文位置无效，请从书架重新打开。'}</Text>
      {disabled ? <Pressable onPress={()=>move(0,0)}><Text style={s.action}>从头阅读</Text></Pressable>
        : <Pressable onPress={()=>{ activeChapter.current=undefined; setRetry(n=>n+1); }}><Text style={s.action}>重试</Text></Pressable>}
    </View> : !page || page.chapter.id !== chapterId ? <ActivityIndicator style={s.root} color={colors.primary}/>
      : <ScrollView key={key + displayLanguage} ref={scroll} contentContainerStyle={s.article} keyboardShouldPersistTaps="handled"
          onLayout={e => setViewportHeight(e.nativeEvent.layout.height)}
          onContentSizeChange={(_, height) => setContentHeight(height)}
          scrollEventThrottle={120} onScroll={({nativeEvent:event})=>{
            const top = event.contentOffset.y;
            if (!focused.current || restoreParagraph.current !== null || !positions.current.size || top < 0 || !event.layoutMeasurement.height) return;
            // Short translations can clamp several paragraphs to the same scroll
            // offset. Keep the requested paragraph until the reader scrolls away.
            if (followOffset.current !== null) {
              const max = Math.max(0, event.contentSize.height - event.layoutMeasurement.height);
              if (Math.abs(top - Math.min(max, followOffset.current)) < PLAYBACK_FOLLOW_TOLERANCE) return;
              followOffset.current = null;
            }
            if (continuous) pauseFollow(true);
            let current = start;
            for (const [pos,{y}] of positions.current) if (y <= top + 48) current = Math.max(current,pos);
            if (top > 0 && top + event.layoutMeasurement.height >= event.contentSize.height - 2) current = end - 1;
            setVisible(current);
          }}>
        {info.title !== book.title && <Text selectable style={s.heading}>{info.title}</Text>}
        {!!info.url && <Pressable accessibilityRole="link" style={s.button} onPress={async () => {
          try { await Linking.openURL(readingSourceUrl(info.url!)); }
          catch (err) { setStatus('无法打开收藏网页，' + String(err)); }
        }}><Text style={s.action}>打开收藏网页 ↗</Text></Pressable>}
        <Text style={s.tip}>{canSelectWords ? '点英文单词查义，长按段落选词或收藏' : bilingual ? '长按段落查看双语、选词或收藏' : '长按段落可收藏原文'}
          {mixed && displayLanguage !== 'both' ? '。没有对照的段落保留原文。' : ''}</Text>
        {!!status && <Text accessibilityLiveRegion="polite" style={s.action}>{status}</Text>}
        {page.chapter.paragraphs.slice(start,end).map((p,i) => {
          const paragraphIndex = i + start;
          const display = paragraphDisplay(p, displayLanguage);
          const target = !resume && paragraphIndex === initial.paragraphIndex && chapterId === initial.chapterId;
          const current = playing === paragraphIndex && audio.state?.phase !== 'error';
          let offset = 0;
          return <Pressable key={paragraphIndex} style={[s.paragraph, target && s.target,
            current && s.playing]}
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
              positions.current.set(paragraphIndex, e.nativeEvent.layout);
              if (restoreParagraph.current === paragraphIndex) {
                restoreParagraph.current = null;
                follow(paragraphIndex, false);
              }
            }}>
            <View style={s.body}>
              {display !== 'zh' && <Text selectable={false} style={originalText}>{sentenceParts(p.en).map((part,k) => {
                const index = offset;
                offset += part.text.length;
                if (!part.word) return part.text;
                const variants: string[] = vocabularyLookupTokens(part.word);
                const match = variants.includes(highlight);
                const study = variants.some(w=>page.plan[w]==='study');
                return <Text key={k} style={match ? s.match : study ? s.study : undefined}
                  onPress={()=>openParagraph(paragraphIndex,index)}>{part.text}</Text>;
              })}</Text>}
              {display !== 'en' && <Text selectable={false} style={display === 'zh' ? originalText : translationText}>{p.zh}</Text>}
            </View>
            {audio.voice && <DialoguePlaybackButton
              accessibilityLabel={current ? `停止第 ${paragraphIndex+1} 段` : `播放第 ${paragraphIndex+1} 段`}
              isPlaying={current} loading={current && audio.state?.phase === 'loading'}
              onPress={() => { pauseFollow(false); audio.single(spoken, paragraphIndex); }} />}
          </Pressable>;
        })}
        {book.credit ? <ReadingCredit book={book} voice={audio.voice} /> :
          !!book.license && <Text style={s.kicker}>{book.license}</Text>}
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
    {!!preferenceError && <Text accessibilityRole="alert" style={s.error}>{preferenceError}</Text>}
    {ready && <>
      {continuous && followPaused && <View style={s.followBar}>
        <PlaybackFollowButton onPress={() => { pauseFollow(false); follow(speakFrom, true); }} />
      </View>}
      <ReaderPlaybackDock options={bilingual ? readingLanguages : []} language={language} onLanguage={chooseLanguage}>
        <ReaderDockButton label="目录" onPress={() => { audio.stop(); showPicker(true); }} />
        <ReaderDockButton label="词汇" onPress={onPlan} />
      </ReaderPlaybackDock>
      {continuous && <ReaderAudioPlayer title={info.title === book.title ? title : info.title}
        meta={`${spoken === 'zh' ? '中文' : '英文'} · 配音 ${speakFrom+1}/${info.count}`}
        progress={(speakFrom+1)/info.count} isPlaying={audio.active} loading={audio.state?.phase === 'loading'}
        playbackRate={audio.rate} onToggle={togglePlayback} onSpeed={() => showSpeed(true)} onClose={audio.stop}
        previousDisabled={speakFrom <= start} nextDisabled={speakFrom >= end - 1}
        onPrevious={() => playFrom(speakFrom - 1)} onNext={() => playFrom(speakFrom + 1)} />}
      {speedOpen && <ReaderSpeedModal visible rates={QUEST_AUDIO_RATES} playbackRate={audio.rate}
        insetsBottom={insets.bottom} locale="zh" onSelect={rate => { audio.chooseRate(rate); showSpeed(false); }}
        onClose={() => showSpeed(false)} />}
    </>}
    {picker && <Modal visible transparent onRequestClose={()=>showPicker(false)}>
      <SelectionSheet title="章节目录" onClose={()=>showPicker(false)}>
        {book.chapters.map((chapter,index)=><SelectionOption key={chapter.id} title={chapter.title}
          detail={chapter.count + ' 段'} selected={chapter.id===chapterId} onPress={()=>{showPicker(false); move(index,0);}} />)}
      </SelectionSheet>
    </Modal>}
    {selection && selected && <ReadingSentencePanel
      account={account} book={book} anchor={{...anchor,paragraphIndex:selection.paragraphIndex}}
      paragraph={selected} initialWordOffset={selection.offset}
      playback={audio.voice ? { uri: clipUri(audio.voice, spoken, selection.paragraphIndex), playbackRate: audio.rate } : undefined}
      lookup={w=>{ resumeAfterLookup.current = false; setSelection(undefined); onLookup(w); }} onClose={closeSelection} />}
  </View>;
}

const styles = (c:ThemePalette) => StyleSheet.create({
  root:{ flex:1,backgroundColor:c.background },
  bar:{ flexDirection:'row', alignItems:'center', paddingHorizontal:8, borderBottomColor:c.border,borderBottomWidth:1,minHeight:54 },
  footer:{ borderTopWidth:1, borderTopColor:c.border,justifyContent:'space-between',borderBottomWidth:0 },
  button:{ paddingHorizontal:8,minHeight:44,justifyContent:'center' },
  action:{ color:c.primaryDark,fontWeight:'600',fontSize:14 },
  article:{ width:'100%',maxWidth:780,alignSelf:'center',padding:spacing.md,paddingBottom:spacing.xl },
  heading:{ fontSize:25,lineHeight:35,fontWeight:'700',color:c.foreground,marginVertical:10 },
  kicker:{ color:c.mutedForeground,fontSize:13,lineHeight:20 },
  tip:{ color:c.mutedForeground,fontSize:13,lineHeight:22, marginBottom:14 },
  paragraph:{ flexDirection:'row',padding:spacing.md,
    gap:spacing.sm,borderRadius:surfaceRadius.card },
  body:{ flex:1,gap:spacing.xs,paddingBottom:spacing.md,borderBottomWidth:1,borderBottomColor:c.border },
  followBar:{ alignItems:'flex-end', paddingHorizontal:spacing.md, paddingVertical:spacing.xs },
  playing:{ backgroundColor:c.primarySoft },
  match:{ backgroundColor:c.primarySoft,color:c.primaryDark,fontWeight:'700' },
  study:{ color:c.primaryDark,textDecorationLine:'underline',fontWeight:'600' },
  target:{ backgroundColor:c.surface,borderRadius:surfaceRadius.card },
  notice:{ padding:24,gap:16 }, error:{ color:c.error },
});
