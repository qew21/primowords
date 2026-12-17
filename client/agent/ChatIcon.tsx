import { useEffect, useRef, useState, type ComponentProps } from 'react';
import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import { AccessibilityInfo, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useAppTheme } from '../components/AppThemeProvider';

type Props = {
  icon: ComponentProps<typeof Ionicons>['name'];
  label: string;
  onPress: () => void;
  disabled?: boolean;
  primary?: boolean;
  count?: number;
};

export function ChatIcon({icon, label, onPress, disabled, primary, count}: Props) {
  const {colors} = useAppTheme();
  const color = primary ? colors.primaryForeground : colors.primaryDark;
  const tooltip = Platform.OS === 'web' ? {title: label} : {};
  return <Pressable {...tooltip} accessibilityRole="button" accessibilityLabel={label}
    disabled={disabled} accessibilityState={{disabled: !!disabled}} onPress={onPress}
    style={({pressed}) => [styles.icon, {backgroundColor: primary ? colors.primary : pressed ? colors.primarySoft : 'transparent',
      opacity: disabled ? 0.42 : pressed ? 0.75 : 1}]}>
    <Ionicons name={icon} size={20} color={color} accessible={false} />
    {count !== undefined && <Text style={{fontSize:12, color}}>{count}</Text>}
  </Pressable>;
}

export function CopyMessage({text, english, answer = false}: {text:string; english:boolean; answer?:boolean}) {
  const {colors} = useAppTheme();
  const [result,setResult] = useState<'idle'|'done'|'error'>('idle');
  const sequence = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    setResult('idle');
    return () => { sequence.current++; clearTimeout(timer.current); };
  }, [text]);
  async function copy() {
    const id = ++sequence.current;
    clearTimeout(timer.current);
    try {
      if (!await Clipboard.setStringAsync(answer ? text + (english ? '\n\n[AI-generated · DeepSeek]' : '\n\n【AI 生成 · DeepSeek】') : text)) throw new Error('Clipboard unavailable');
      if (id !== sequence.current) return;
      setResult('done');
      if (Platform.OS !== 'web') AccessibilityInfo.announceForAccessibility(english ? 'Copied' : '已复制');
      timer.current = setTimeout(() => setResult('idle'), 1600);
    } catch {
      if (id === sequence.current) setResult('error');
    }
  }
  const label = answer ? (english ? 'Copy answer' : '复制回答') : (english ? 'Copy question' : '复制提问');
  return <View style={styles.status}>
    {result === 'error' && <Text accessibilityRole="alert" style={{color:colors.error,fontSize:12}}>
      {english ? 'Copy failed. Retry' : '复制失败，请重试'}
    </Text>}
    <ChatIcon label={result === 'done' ? (english ? 'Copied' : '已复制') : label}
      icon={result === 'done' ? 'checkmark-circle' : 'copy-outline'} onPress={() => void copy()} />
  </View>;
}

const styles = StyleSheet.create({
  icon: {minWidth:44,height:44,borderRadius:22,flexDirection:'row',alignItems:'center',justifyContent:'center',gap:3},
  status: {flexDirection:'row',alignItems:'center',flexShrink:1},
});
