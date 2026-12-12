import { useCallback, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { parseReadingLocation, readingWord, type ReadingAnchor } from '../../shared/reading-library';
import { ReadingBook } from '../components/ReadingBook';
import { ReadingShelf } from '../components/ReadingShelf';
import { ReadingImport } from '../components/ReadingImport';
import { ReadingStoryPreview } from '../components/ReadingStoryPreview';
import { storyPreview, storySource } from '../lib/reading-story-preview';
import { clipUri } from '../lib/reading-audio';
import { useReadingNarration } from '../hooks/useReadingNarration';
import { SentencePressable } from '../components/SentencePressable';
import { ReadingSentencePanel } from '../components/ReadingSentencePanel';
import { FavoriteIcon } from '../components/FavoriteIcon';
import { DialoguePlaybackButton } from '../components/DialoguePlaybackButton';
import { ReadingPlan } from '../components/ReadingPlan';
import { PersonalDecks } from '../components/PersonalDecks';
import { useThemeStyles } from '../components/AppThemeProvider';
import { useSafeBack } from '../hooks/useSafeBack';
import {
  getReadingExamples, getReadingUserId, importReadingMaterial, listReadingMarks, listShelf,
  readingLocation, setPreferredReadingExample, setReadingSaved, type ReadingExample, type ShelfEntry,
} from '../lib/reading-library';
import type { ThemePalette } from '../theme';

const PAGE_SIZE = 40;
function Excerpts({ account, books, word, onBack, onLookup }: {
  account:string; books:ShelfEntry[]; word:string; onBack:()=>void; onLookup:(word:string)=>void;
}) {
  const router = useRouter();
  const s = useThemeStyles(styles);
  const [list,setList] = useState<ReadingExample[]>();
  const [limit,setLimit] = useState(PAGE_SIZE);
  const [version,refresh] = useState(0);
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  const locked = useRef(false);
  const [selection, select] = useState<ReadingExample>();
  const [playingId, setPlayingId] = useState<string>();
  const byId = useMemo(() => new Map(books.map(book => [book.id, book])), [books]);
  const selectedBook = selection && byId.get(selection.materialId);
  const narrated = useMemo(() => new Set(list?.filter(item => storySource(item, item)).map(item => item.id)), [list]);
  const story = storyPreview.indexed.material;
  const audio = useReadingNarration(story.id, story.revision, story.chapters[0].id, narrated.size > 0);
  const openPanel = (item: ReadingExample) => {
    if (locked.current) return;
    if (byId.get(item.materialId)?.revision !== item.revision) {
      setError('找不到对应版本的原文，请重新打开书架。');
      return;
    }
    audio.stop();
    select(item);
  };
  const dismiss = () => { select(undefined); refresh(v=>v+1); };
  useFocusEffect(useCallback(()=>{
    let active = true;
    setError('');
    void (word ? getReadingExamples(account,word) : listReadingMarks(account,limit+1))
      .then(rows => { if (active) setList(rows); })
      .catch(err => { if (active) { setList(undefined); setError(String(err)); } });
    return () => { active = false; };
  },[account,word,version,limit]));
  const update = async (example:ReadingExample,pin:boolean) => {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    try {
      if (pin) await setPreferredReadingExample(account,example,!example.preferred);
      else await setReadingSaved(account,example,!example.saved);
      refresh(v=>v+1);
    } catch (err) { setError(String(err)); }
    finally { locked.current = false; setBusy(false); }
  };
  return <View style={s.list}>
    <View style={s.bar}>
      <Pressable accessibilityRole="button" onPress={onBack} style={s.button}><Text style={s.link}>返回</Text></Pressable>
      <Text style={s.title} numberOfLines={1}>{word ? word + ' · 阅读出处' : '我的摘录'}</Text>
    </View>
    {!!error && <Pressable onPress={()=>refresh(v=>v+1)} style={s.card}><Text accessibilityRole="alert" style={s.error}>{error}　点此重试</Text></Pressable>}
    {!!audio.error && <Text accessibilityRole="alert" style={s.error}>{audio.error}</Text>}
    {list ? <FlatList data={list.slice(0,limit)} keyExtractor={item=>item.id} contentContainerStyle={s.items}
      ListEmptyComponent={<Text style={s.muted}>{word ? '书架中还没有这个词的原文。' : '还没有摘录。阅读时长按段落收藏原文，或点单词收藏出处。'}</Text>}
      ListFooterComponent={list.length>limit ? <Pressable style={s.button} onPress={()=>setLimit(n=>n+PAGE_SIZE)}><Text style={s.link}>加载更多</Text></Pressable>
        : word && list.length === 20 ? <Text style={s.muted}>优先展示收藏和主例句，最多显示 20 处。</Text> : null}
      renderItem={({item}) => {
        const playing = playingId === item.id && audio.active;
        return <View style={s.card}>
          <View style={s.sourceRow}>
            <Text style={[s.muted,s.grow]}>{[item.title,item.chapterTitle===item.title ? null : item.chapterTitle].filter(Boolean).join(' · ')}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel={item.saved ? '取消收藏' : '收藏出处'}
              accessibilityState={{ selected: item.saved, disabled: busy }}
              disabled={busy} style={s.star} onPress={()=>{ if (playing) audio.stop(); void update(item,false); }}>
              <FavoriteIcon selected={item.saved} />
            </Pressable>
          </View>
          {!!item.word && <Text style={s.word}>{item.word}{item.preferred ? '　★ 主例句' : ''}</Text>}
          <View style={s.sourceRow}>
            <SentencePressable accessibilityRole="button" accessibilityHint="长按打开选词与收藏面板"
              style={s.grow} onPress={()=>router.push(readingLocation(item))} onLongPress={()=>openPanel(item)}>
              {!!item.en && <Text numberOfLines={6} style={s.body}>{item.en}</Text>}
              {!!item.zh && <Text numberOfLines={4} style={s.muted}>{item.zh}</Text>}
            </SentencePressable>
            {audio.voice && narrated.has(item.id) && <DialoguePlaybackButton isPlaying={playing}
              loading={playing && audio.state?.phase === 'loading'} accessibilityLabel={playing ? '停止语音' : '播放语音'}
              onPress={() => {
                if (playingId !== item.id) audio.stop();
                setPlayingId(item.id);
                audio.single('en', item.paragraphIndex);
              }} />}
          </View>
          <View style={s.row}>
            <Pressable accessibilityRole="button" style={s.button} onPress={()=>router.push(readingLocation(item))}><Text style={s.link}>查看原文</Text></Pressable>
            {!!item.word && <Pressable accessibilityRole="button" disabled={busy} style={s.button} onPress={()=>void update(item,true)}><Text style={s.link}>{item.preferred ? '取消主例句' : '设为主例句'}</Text></Pressable>}
          </View>
        </View>;
      }}
    /> : !error && <ActivityIndicator />}
    {selection && selectedBook && <ReadingSentencePanel account={account} book={selectedBook}
      anchor={{ materialId: selection.materialId, revision: selection.revision, chapterId: selection.chapterId,
        paragraphIndex: selection.paragraphIndex }} paragraph={selection} onClose={dismiss}
      playback={audio.voice && narrated.has(selection.id)
        ? { uri: clipUri(audio.voice,'en',selection.paragraphIndex), playbackRate: audio.rate } : undefined}
      lookup={value => { dismiss(); if (value !== word) onLookup(value); }} />}
  </View>;
}

type Library = {account:string;books:ShelfEntry[]};
export default function ReadingScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{view?:string;book?:string;word?:string;materialId?:string;chapterId?:string;revision?:string;paragraphIndex?:string;resume?:string}>();
  const [library,setLibrary] = useState<Library>();
  const [verified,setVerified] = useState(false);
  const [error,setError] = useState('');
  const [version,reload] = useState(0);
  const insets = useSafeAreaInsets();
  const back = useSafeBack(undefined,params.view || params.materialId ? '/reading' : '/(tabs)/quests');
  const s = useThemeStyles(styles);
  const go = (view:string, extra:Record<string,string>={})=>router.push({pathname:'/reading',params:{view,...extra}});
  const lookup = (word:string)=>go('excerpts',{word});
  const open = (anchor:ReadingAnchor,word:string)=>router.push(readingLocation({...anchor,word}));
  const focused = useRef(false);
  useFocusEffect(useCallback(()=>{
    let active=true;
    focused.current=true;
    setError('');
    void (async()=>{
      const account = await getReadingUserId();
      const books = await listShelf(account);
      if (active) { setLibrary({account,books}); setVerified(true); }
    })().catch(err=>{ if (active) setError(String(err)); });
    return ()=>{ active=false; focused.current=false; setVerified(false); };
  },[version]));
  const route = useMemo(()=>{
    try {
      const initial = parseReadingLocation(params);
      const word = params.word ? readingWord(params.word) : '';
      return { initial, word, failure:'' };
    } catch (err) { return {initial:null,word:'',failure:String(err)}; }
  },[params.materialId,params.chapterId,params.paragraphIndex,params.revision,params.word]);
  const book = library?.books.find(b=>b.id===(route.initial?.materialId ?? params.book));
  const missing = library && (route.initial || params.view==='plan') && (!book || (route.initial && book.revision!==route.initial.revision));
  const failure = error || route.failure || (missing ? '找不到对应版本的原文，请检查当前账号和本机书架。' : '');
  const content = () => {
    if (failure) return <View style={s.card}>
      <Text accessibilityRole="alert" style={s.error}>{failure}</Text>
      <Pressable style={s.button} onPress={()=>reload(v=>v+1)}><Text style={s.link}>重新读取</Text></Pressable>
      <Pressable style={s.button} onPress={back}><Text style={s.link}>返回</Text></Pressable>
    </View>;
    if (!library) return <ActivityIndicator style={s.root} />;
    const {account,books} = library;
    if (route.initial && book) return <ReadingBook key={account+'-'+book.id+'-'+book.revision} account={account} book={book} initial={route.initial} highlight={route.word}
      resume={params.resume==='yes'} onBack={back} onLookup={lookup} onPlan={()=>go('plan',{book:book.id})} />;
    if (params.view==='plan' && book) return <ReadingPlan account={account} book={book} onBack={back} onOpen={open} />;
    if (params.view==='decks') return <PersonalDecks userId={account} onBack={back} onLookup={lookup} />;
    if (params.view==='excerpts') return <Excerpts key={account+'-'+route.word} account={account} books={books} word={route.word} onLookup={lookup} onBack={back} />;
    if (params.view === 'story') {
      const existing = books.find(entry => entry.id === storyPreview.indexed.material.id);
      return <ReadingStoryPreview added={!!existing} onBack={back} onRead={async item => {
        if (!existing) await importReadingMaterial(account, item);
        if (!focused.current) return;
        const { material } = item;
        const position = existing?.position ?? {
          materialId: material.id, revision: material.revision,
          chapterId: material.chapters[0].id, paragraphIndex: 0,
        };
        const { params } = readingLocation(position);
        router.replace({ pathname: '/reading', params: { ...params, resume: 'yes' } });
      }} />;
    }
    if (params.view==='import') return <ReadingImport onStory={()=>go('story')} onImport={async item=>{
      await importReadingMaterial(account,item);
      if (focused.current) back();
    }} onBack={back} />;
    return <ReadingShelf books={books} account={account} onBack={back} onReload={()=>reload(v=>v+1)}
      onLookup={lookup} onPlan={book=>go('plan',{book:book.id})} onImport={()=>go('import')}
      onDecks={()=>go('decks')} onMarks={()=>go('excerpts')} onOpen={entry=>{
        const {params} = readingLocation(entry.position ?? {materialId:entry.id,revision:entry.revision,chapterId:entry.chapters[0].id,paragraphIndex:0});
        router.push({pathname:'/reading',params:{...params,resume:'yes'}});
      }} />;
  };
  return <View style={[s.root,{paddingTop:insets.top,paddingBottom:insets.bottom}]}>
    {!verified && !failure && <ActivityIndicator style={s.root} />}
    <View key={library?.account} style={[s.root,!verified && !failure && {display:'none'}]}>
      {content()}
    </View>
  </View>;
}
const styles = (c:ThemePalette)=>StyleSheet.create({
  root:{flex:1,backgroundColor:c.background},
  list:{flex:1,width:'100%',maxWidth:800,alignSelf:'center'},
  bar:{flexDirection:'row',alignItems:'center',gap:20,paddingHorizontal:16,minHeight:60},
  button:{minHeight:44,justifyContent:'center'},
  title:{color:c.foreground,fontWeight:'700',fontSize:20,flex:1},
  row:{flexDirection:'row',flexWrap:'wrap',gap:18},
  sourceRow:{flexDirection:'row',alignItems:'flex-start',gap:10},
  grow:{flex:1,minWidth:0},
  star:{width:40,height:40,alignItems:'center',justifyContent:'center'},
  items:{padding:16,gap:12},
  card:{padding:16,backgroundColor:c.surface,borderRadius:16,gap:8,borderWidth:1,borderColor:c.border},
  word:{color:c.primaryDark,fontWeight:'700',fontSize:18,marginVertical:6},
  body:{color:c.foreground,fontSize:17,lineHeight:27,marginVertical:6},
  muted:{color:c.mutedForeground,fontSize:15,lineHeight:23},
  link:{color:c.primaryDark,fontWeight:'600'},error:{color:c.error,fontSize:16,lineHeight:23},
});
