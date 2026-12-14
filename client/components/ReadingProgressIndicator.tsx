import { useAppPreferences } from '../lib/app-preferences';
import { Alert, Text, TouchableOpacity, View } from 'react-native';
import { useReadingProgress } from '../hooks/useReadingProgress';
import { retryReadingProgress, readingProgressKey, saveReadingProgress } from '../lib/reading-progress';
import { useAppTheme } from './AppThemeProvider';

/** Small native ring; no image assets, SVG runtime or additional list row. */
export function ReadingProgressIndicator({ kind = 'quest', id, editable = false }: { kind?: 'quest'; id: string | number; editable?: boolean }) {
  const { colors } = useAppTheme();
  const state = useReadingProgress();
  const record = state.records.get(readingProgressKey(kind, id));
  const progress = record?.completed ? 1 : record?.progress ?? 0;
  const english = useAppPreferences().locale === 'en';
  const label = english
    ? state.error ? 'Reading progress failed. Tap to retry.' : !state.ready ? 'Loading progress' : record?.completed ? 'Completed' : progress > 0 ? `Read ${Math.round(progress * 100)}%` : 'Unread'
    : state.error ? '阅读进度保存或读取失败，点击重试' : !state.ready ? '正在读取阅读进度' : record?.completed ? '已读完' : progress > 0 ? `阅读进度 ${Math.round(progress * 100)}%` : '未阅读';
  const color = record?.completed ? colors.primaryDark : colors.primary;
  const showProgress = state.ready && !state.error;
  // Paint one complete border, then overlay only the shorter arc. Neither a
  // completed ring nor its filled portion has two clipped halves to join.
  const inverted = progress > 0.5;
  const arcProgress = inverted ? 1 - progress : progress;
  const arcColor = inverted ? colors.border : color;
  const ring = <View style={{ width: 18, height: 18, flexShrink: 0, borderRadius: 9, alignItems: 'center', justifyContent: 'center' }}>
    <View style={{ position: 'absolute', width: 18, height: 18, borderRadius: 9, borderWidth: 2, borderColor: showProgress && inverted ? color : colors.border }} />
    {showProgress && arcProgress > 0 ? <View style={{ position: 'absolute', width: 18, height: 18, transform: [{ rotate: `${inverted ? progress * 360 : 0}deg` }] }}>
      <View style={{ position: 'absolute', left: 9, width: 9, height: 18, overflow: 'hidden' }}>
        <View style={{ position: 'absolute', left: -9, width: 18, height: 18, borderRadius: 9, borderWidth: 2, borderTopColor: arcColor, borderRightColor: arcColor, borderBottomColor: 'transparent', borderLeftColor: 'transparent', transform: [{ rotate: `${-135 + arcProgress * 360}deg` }] }} />
      </View>
    </View> : null}
    {state.error ? <Text style={{ color: colors.error, fontSize: 11, fontWeight: '700' }}>!</Text> : record?.completed ? <Text style={{ color, fontSize: 10, fontWeight: '700' }}>✓</Text> : null}
  </View>;
  if (!editable && !state.error) return <View accessible accessibilityLabel={label}>{ring}</View>;
  return <TouchableOpacity accessibilityRole="button" accessibilityLabel={label} hitSlop={10} onPress={() => {
    if (state.error) { void retryReadingProgress().catch(error => Alert.alert(english ? 'Could not restore progress' : '阅读进度未恢复', String(error))); return; }
    const account = state.account;
    if (!account || !state.ready) return;
    const save = (reset: boolean) => { void saveReadingProgress(account, kind, String(id), { completed: true }, reset).catch(error => Alert.alert(english ? 'Could not save progress' : '阅读进度保存失败', String(error))); };
    Alert.alert(english ? 'Reading progress' : '阅读进度', label, [
      ...(record?.completed ? [] : [{ text: english ? 'Mark as read' : '标记为已读完', onPress: () => save(false) }]),
      { text: english ? 'Reset progress' : '重置进度', onPress: () => save(true) },
      { text: english ? 'Cancel' : '取消', style: 'cancel' },
    ]);
  }}>{ring}</TouchableOpacity>;
}
