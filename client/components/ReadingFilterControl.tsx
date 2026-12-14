import { useAppPreferences } from '../lib/app-preferences';
import { Alert, Platform, Text, TouchableOpacity, type TextStyle } from 'react-native';
import type { ReadingFilterMode } from '../hooks/useReadingFilter';
import { DisclosureChevron } from './DisclosureChevron';
import { useAppTheme } from './AppThemeProvider';

export function ReadingFilterControl({ label, mode, onChange, style }: { label: string; mode: ReadingFilterMode; onChange: (mode: ReadingFilterMode) => void; style: TextStyle }) {
  const { colors } = useAppTheme();
  const english = useAppPreferences().locale === 'en';
  const title = english ? 'Reading status' : '阅读状态';
  const labels = english
    ? { all: 'All', unread: 'Unfinished', completed: 'Completed' }
    : { all: '全部内容', unread: '未完成', completed: '已完成' };
  return <TouchableOpacity
    style={{ flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 1 }}
    accessibilityRole="button"
    accessibilityLabel={`${title} · ${labels[mode]}`}
    hitSlop={8}
    onPress={() => Alert.alert(title, undefined, [
      ...(['all', 'unread', 'completed'] as const).map(value => ({ text: labels[value], onPress: () => onChange(value) })),
      ...(Platform.OS === 'ios' ? [{ text: english ? 'Cancel' : '取消', style: 'cancel' as const }] : []),
    ], { cancelable: true })}
  ><Text style={[style, { flexShrink: 1 }]}>{label}{mode === 'all' ? '' : ` · ${labels[mode]}`}</Text><DisclosureChevron size={16} color={style.color ?? colors.mutedForeground} /></TouchableOpacity>;
}
