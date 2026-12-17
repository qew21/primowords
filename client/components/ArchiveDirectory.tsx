import { Feather } from '@expo/vector-icons';
import { useState } from 'react';
import { Text, TouchableOpacity, View, StyleSheet, Modal } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAppPreferences } from '../lib/app-preferences';
import { isGameSettingReaderCategory } from '../lib/game-settings-navigation';
import type { GameSettingCategory, GameSettingCategoryCode } from '../types/genshin';
import { spacing, surfaceRadius, type ThemePalette } from '../theme';
import { useAppTheme, useThemeStyles } from './AppThemeProvider';
import { DisclosureChevron } from './DisclosureChevron';
import { SelectionOption, SelectionSheet } from './SelectionSheet';
import { GameSettingTextReaderPanel } from './GameSettingTextReaderPanel';
import { gameSettingLabels } from './game-labels';
import index from '../lib/archive-links.json';

const sections = [
  ['角色','Characters','users',['characters','battle','profiles','stories','skills','constellations','outfits']],
  ['装备','Equipment','shield',['equipment','relics','wings','skins']],
  ['世界','World','compass',['places','monsters','wildlife','domains']],
  ['物品','Items','package',['materials','recipes','specialties','questItems','gadgets','music','fishing']],
  ['典藏','Collections','book-open',['books','documents','namecards','cards','furniture','suites']],
  ['剧情','Story','film',['sceneTexts','cinematics','subtitles','hangouts','commissions']],
  ['其他','More','grid',['npcs','interactions','system','achievements','tutorials','tips']],
] as const;

export function ArchiveDirectory({active,setActive,categories, battleCount, battleError, onOpen}: {
  active:string; setActive:(section:string)=>void;
  categories:GameSettingCategory[]; battleCount:number|null; battleError?:string|null;
  onOpen:(category:GameSettingCategoryCode|'battle')=>void;
}) {
  const {colors}=useAppTheme();
  const styles=useThemeStyles(makeStyles);
  const en=useAppPreferences().locale==='en';
  return <View style={{gap:spacing.sm}}>{sections.map(([zh,title,icon,codes])=>{
    const expanded=active===zh;
    const items=codes.flatMap<{code:GameSettingCategoryCode|'battle';label:string;count:string}>(code=>{
      if(code==='battle')return [{code,label:en?'Battle voices':'战斗语音',count:battleError||battleCount?.toLocaleString()||'…'}];
      const row=categories.find(c=>c.code===code);
      if(!row)return [];
      return [{code,label:gameSettingLabels[en?'en':'zh'][code],count:row.count.toLocaleString()}];
    });
    if(!items.length)return null;
    return <View key={zh} style={styles.card}>
      <TouchableOpacity accessibilityRole="button" accessibilityState={{expanded}} style={styles.row}
        onPress={()=>setActive(expanded?'':zh)}>
        <View style={styles.glyph}><Feather name={icon} size={19} color={colors.primaryDark}/></View>
        <View style={{flex:1}}>
          <Text style={styles.title}>{en?title:zh}</Text>
          {!expanded&&<Text numberOfLines={1} style={styles.meta}>{items.map(x=>x.label).join(' · ')}</Text>}
        </View>
        <DisclosureChevron size={20} color={colors.mutedForeground} direction={expanded?'down':'right'}/>
      </TouchableOpacity>
      {expanded && items.map(item=><TouchableOpacity key={item.code} accessibilityRole="button"
        style={[styles.row,styles.sub]} onPress={()=>onOpen(item.code)}>
        <Text style={[styles.label,{flex:1}]}>{item.label}</Text>
        <Text style={styles.meta}>{item.count}</Text>
        <DisclosureChevron size={16} color={colors.mutedForeground} direction="right"/>
      </TouchableOpacity>)}
    </View>;
  })}</View>;
}

type Link=string[];
export function ArchiveLinks({owner, id}: {owner:'quests'|'characters';id:string|number}) {
  const rows=(index[owner] as Record<string,Link[]>)[id];
  const en=useAppPreferences().locale==='en';
  const styles=useThemeStyles(makeStyles);
  const {colors}=useAppTheme();
  const [selection,setSelection]=useState('');
  const [language,setLanguage]=useState<'en'|'zh'|'ja'|'both'>('both');
  if(!rows?.length)return null;
  const category=selection.split(':')[0];
  const back=()=>{setSelection(rows.length>1&&selection!=='list'?'list':'');return true;};
  const caption=owner==='characters'?(en?'Profile & stories':'角色资料与故事'):rows.some(([key])=>key.startsWith('cinematics:'))?(en?'Cutscene subtitles':'过场字幕'):(en?'Quest notes':'任务补充');
  return <>
    <TouchableOpacity accessibilityRole="button" onPress={()=>setSelection(rows.length===1?rows[0][0]:'list')} style={styles.link}>
      <Feather name={owner==='characters'?'book-open':'file-text'} size={16} color={colors.primaryDark}/>
      <Text style={styles.linkLabel}>{caption}</Text>
      <DisclosureChevron color={colors.primaryDark} size={16} direction="right"/>
    </TouchableOpacity>
    {!!selection&&<Modal visible transparent animationType="slide" onRequestClose={back}>
      {isGameSettingReaderCategory(category)?<SafeAreaView style={{flex:1,backgroundColor:colors.background}}>
        <GameSettingTextReaderPanel key={selection} category={category} entryId={selection} header={<></>}
          language={language} onLanguageChange={setLanguage} japaneseEnabled={language==='ja'} onBack={back}/>
      </SafeAreaView>:<SelectionSheet title={caption} onClose={back}>
        {rows.map(([key,zh,title])=><SelectionOption key={key} title={en?title:zh}
          detail={gameSettingLabels[en?'en':'zh'][key.split(':')[0] as GameSettingCategoryCode]} selected={false} onPress={()=>setSelection(key)}/>)}
      </SelectionSheet>}
    </Modal>}
  </>;
}
const makeStyles=(colors:ThemePalette)=>StyleSheet.create({
  card:{backgroundColor:colors.surface,borderRadius:surfaceRadius.card,borderWidth:1,borderColor:colors.border,overflow:'hidden'},
  row:{flexDirection:'row',alignItems:'center',paddingHorizontal:spacing.lg,paddingVertical:spacing.md,gap:spacing.md,minHeight:50},
  glyph:{width:36,height:36,alignItems:'center',justifyContent:'center',backgroundColor:colors.primarySoft,borderRadius:12},
  title:{fontSize:16,fontWeight:'600',color:colors.foreground},
  label:{fontSize:15,color:colors.foreground},
  meta:{fontSize:12,color:colors.mutedForeground,marginTop:3,flexShrink:1},
  sub:{marginLeft:spacing.lg,paddingLeft:0,borderTopWidth:StyleSheet.hairlineWidth,borderColor:colors.border},
  link:{flexDirection:'row',alignItems:'center',gap:spacing.sm,alignSelf:'flex-start',paddingHorizontal:spacing.md,minHeight:42,marginVertical:spacing.sm,borderRadius:12,backgroundColor:colors.primarySoft},
  linkLabel:{fontSize:14,fontWeight:'600',color:colors.primaryDark},
});
