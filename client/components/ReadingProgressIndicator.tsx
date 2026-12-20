import { useAppPreferences } from '../lib/app-preferences';
import { useState } from 'react';
import { Modal, Text, TouchableOpacity, View } from 'react-native';
import { SelectionSheet } from './SelectionSheet';
import { confirmAction, showActionError } from '../lib/confirm-action';
import { useReadingProgress } from '../hooks/useReadingProgress';
import { retryReadingProgress, readingProgressKey, saveReadingProgress } from '../lib/reading-progress';
import { useAppTheme } from './AppThemeProvider';

/** Small native ring; no image assets, SVG runtime or additional list row. */
export function ReadingProgressIndicator({ kind = 'quest', id, editable = false }: { kind?: 'quest'; id: string | number; editable?: boolean }) {
  const { colors } = useAppTheme();
  const state = useReadingProgress();
  const [open, setOpen] = useState(false);
  const record = state.records.get(readingProgressKey(kind, id));
  const progress = record?.completed ? 1 : record?.progress ?? 0;
  const canReset = progress > 0 || !!(record?.reader || record?.audio || record?.lastReadAt);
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
  const close = () => setOpen(false);
  const failed = (error: unknown) => {
    console.warn('[reading-progress]', error);
    showActionError(english ? 'Progress not saved' : '阅读进度未保存', english ? 'Tap the progress indicator to retry.' : '请点击进度圆环重试。');
  };
  const save = (reset: boolean) => {
    const account = state.account;
    if (!account || !state.ready) return;
    close();
    void saveReadingProgress(account, kind, String(id), { completed: true }, reset).catch(failed);
  };
  return <>
    <TouchableOpacity accessibilityRole="button" accessibilityLabel={label} hitSlop={10} onPress={() => {
      if (state.error) { void retryReadingProgress().catch(failed); return; }
      if (state.account && state.ready) setOpen(true);
    }}>{ring}</TouchableOpacity>
    {open && <Modal visible transparent animationType="fade" onRequestClose={close}>
      <SelectionSheet title={label} onClose={close}>
        {!record?.completed && <TouchableOpacity accessibilityRole="button" style={{ minHeight: 48, justifyContent: 'center' }} onPress={() => save(false)}>
          <Text style={{ color: colors.primary }}>{english ? 'Mark as read' : '标记为已读完'}</Text>
        </TouchableOpacity>}
        {canReset && <TouchableOpacity accessibilityRole="button" style={{ minHeight: 48, justifyContent: 'center' }}
          onPress={() => confirmAction(english, english ? 'Reset progress?' : '重置阅读进度？',
            english ? 'This will clear the reading and playback positions for this quest.' : '这项任务的阅读位置和播放位置都会清除。',
            english ? 'Reset' : '重置', () => save(true))}>
          <Text style={{ color: colors.error }}>{english ? 'Reset progress' : '重置进度'}</Text>
        </TouchableOpacity>}
      </SelectionSheet>
    </Modal>}
  </>;
}
