import { useState } from 'react';
import { Text, type StyleProp, type TextStyle } from 'react-native';
import { useAppTheme } from '../components/AppThemeProvider';
import { SentenceWordPanel, type SentenceContext } from '../components/SentenceWordPanel';
import { answerWordSelection } from './answer-word-selection';
import type { StorySource } from './story-agent';

export function AnswerText({text,sources,english,onSource,style}: {
  text:string; sources:StorySource[]; english:boolean; onSource:(index:number)=>void; style:StyleProp<TextStyle>;
}) {
  const { colors } = useAppTheme();
  const [selection, select] = useState<SentenceContext | null>(null);
  let offset = 0;
  return <>
    <Text style={style}>{text.split(/(\[[1-9]\d*\]|[a-zA-Z]+(?:['’-][a-zA-Z]+)*)/u).map((part,i) => {
      const start = offset;
      offset += part.length;
      if (i%2 === 0) return part;
      const index = Number(part.slice(1,-1))-1;
      if (part.startsWith('[')) return sources[index] ? <Text key={i} accessibilityRole="link"
        style={{color:colors.primaryDark,textDecorationLine:'underline'}} onPress={()=>onSource(index)}>{part}</Text> : part;
      return <Text key={i} onLongPress={()=>select(answerWordSelection(text,sources.length,start))}>{part}</Text>;
    })}</Text>
    {selection && <SentenceWordPanel sentence={{...selection, excerptLabel: english ? 'AI-generated' : 'AI 生成'}} title={english?'AI · Word lookup':'AI · 选词'} onClose={()=>select(null)}/>}
  </>;
}
