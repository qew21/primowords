import { Alert, Platform, Text, TouchableOpacity, type TextStyle } from 'react-native';
import type { ReadingFilterMode } from '../hooks/useReadingFilter';
import { DisclosureChevron } from './DisclosureChevron';
import { useAppTheme } from './AppThemeProvider';

export function ReadingFilterControl({ label, mode, onChange, style }: { label: string; mode: ReadingFilterMode; onChange: (mode: ReadingFilterMode) => void; style: TextStyle }) {
  const { colors } = useAppTheme();
  return <TouchableOpacity style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }} accessibilityRole="button" accessibilityLabel={`阅读状态筛选，当前${mode === 'all' ? '全部' : mode === 'unread' ? '未完成' : '已完成'}`} hitSlop={8} onPress={() => Alert.alert('阅读状态', undefined, [
    { text: '全部内容', onPress: () => onChange('all') }, { text: '未完成', onPress: () => onChange('unread') }, { text: '已完成', onPress: () => onChange('completed') },
    ...(Platform.OS === 'ios' ? [{ text: '取消', style: 'cancel' as const }] : []),
  ], { cancelable: true })}><Text style={style}>{label}{mode === 'all' ? '' : mode === 'unread' ? ' · 未完成' : ' · 已完成'}</Text><DisclosureChevron size={16} color={style.color ?? colors.mutedForeground} /></TouchableOpacity>;
}
