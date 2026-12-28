import { SettingToggle, SheetCloseButton } from '../components/SettingsControls';
import { useState, useRef } from 'react';
import { Modal, ScrollView, Text, View, Button } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { exportSentencePoster } from '../lib/export-sentence-poster';
import { actionFailure } from '../lib/action-message';
import { storyShareContent } from './story-share';
import type { StoryTurn } from './story-agent';

export function StorySharePreview({turn,english,onClose}: {turn:StoryTurn;english:boolean;onClose:()=>void}) {
  const poster = useRef<View>(null);
  const [include,setInclude] = useState(false);
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  const inputLabel = english ? 'Include my input' : turn.practice ? '显示我的回答' : '显示我的问题';
  const content = storyShareContent(turn,include);
  async function share() {
    if (!poster.current || busy) return;
    setBusy(true);
    setError('');
    try { await exportSentencePoster(poster.current, true); }
    catch (e) { setError(actionFailure(e, english ? 'Could not share the image. Please retry.' : '图片未能分享，请重试。')); }
    finally { setBusy(false); }
  }
  return <Modal visible onRequestClose={onClose} animationType="slide">
    <SafeAreaView style={{flex:1,padding:16,backgroundColor:'#edf2ee',gap:12}}>
      <View style={{flexDirection:'row',alignItems:'center',justifyContent:'space-between'}}>
        <Text style={{fontSize:18,fontWeight:'600',color:'#164b41'}}>{english ? 'Share image' : '分享图片'}</Text>
        <SheetCloseButton label={english ? 'Close' : '关闭分享预览'} onPress={onClose} />
      </View>
      <View style={{flexDirection:'row',alignItems:'center',justifyContent:'space-between'}}>
        <Text style={{color:'#164b41'}}>{inputLabel}</Text>
        <SettingToggle label={inputLabel} english={english} value={include} onChange={setInclude} />
      </View>
      <ScrollView><View ref={poster} collapsable={false} style={{backgroundColor:'#fffefa',padding:24,gap:16}}>
        <Text style={{fontSize:16,fontWeight:'700',color:'#176457'}}>原语单词 · {english?'AI-generated · DeepSeek':'AI 生成 · DeepSeek'}</Text>
        {content.prompt && <Text style={{fontSize:19,fontWeight:'600',color:'#173e34'}}>{content.prompt}</Text>}
        {content.learner && <Text style={{color:'#526b62'}}>{content.learner}</Text>}
        <Text style={{fontSize:16,lineHeight:26,color:'#172c26'}}>{content.reply}</Text>
        {content.sources.map((s,i)=><Text key={i} style={{color:'#176457'}}>{s.numbers.map(n=>'['+n+']').join(' ')} {s.title}</Text>)}
      </View></ScrollView>
      {!!error && <Text accessibilityRole="alert" style={{color:'#962d27'}}>{error}</Text>}
      <Button disabled={busy} title={english?'Share image':'分享图片'} onPress={()=>void share()}/>
    </SafeAreaView>
  </Modal>;
}
