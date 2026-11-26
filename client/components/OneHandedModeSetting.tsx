import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { readOneHandedMode, saveOneHandedMode } from '../lib/one-handed-mode';
import { createSegmentedControlStyles, spacing, typography, type ThemePalette } from '../theme';
import { useAppTheme, useThemeStyles } from './AppThemeProvider';

export function OneHandedModeSetting({ locale }: { locale: 'zh' | 'en' }) {
  const styles = useThemeStyles(createStyles);
  const { colors } = useAppTheme();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [readAttempt, setReadAttempt] = useState(0);
  const savingRef = useRef(false);
  const zh = locale === 'zh';

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    void readOneHandedMode().then((value) => {
      if (active) setEnabled(value);
    }).catch(() => {
      if (active) setError('read');
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [readAttempt]);

  const save = async (value: boolean) => {
    if (loading || savingRef.current || (enabled === value && !error)) return;
    savingRef.current = true;
    setSaving(true);
    try {
      await saveOneHandedMode(value);
      setEnabled(value);
      setError('');
    } catch {
      setError('save');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  return <View testID="one-handed-mode-setting" style={styles.container}>
    <View style={styles.row}>
      <View style={styles.copy}>
        <Text style={styles.title}>{zh ? '单手模式' : 'One-handed mode'}</Text>
      </View>
      {loading || saving ? <ActivityIndicator style={styles.indicator} size="small" color={colors.primary} accessibilityLabel={zh ? (saving ? '正在保存单手模式' : '正在读取单手模式') : (saving ? 'Saving one-handed mode' : 'Loading one-handed mode')} /> : null}
      <View style={styles.segment}>
        {[false, true].map((value) => <TouchableOpacity
          key={String(value)}
          accessibilityRole="button"
          accessibilityLabel={zh ? `${value ? '开启' : '关闭'}单手模式` : `${value ? 'Enable' : 'Disable'} one-handed mode`}
          accessibilityState={{ selected: enabled === value, disabled: loading || saving }}
          disabled={loading || saving}
          onPress={() => void save(value)}
          style={[styles.segmentButton, enabled === value && styles.segmentButtonActive]}
        ><Text style={[styles.segmentText, enabled === value && styles.segmentTextActive]}>{value ? (zh ? '开' : 'On') : (zh ? '关' : 'Off')}</Text></TouchableOpacity>)}
      </View>
    </View>
    {!!error && <View style={styles.errorRow}>
      <Text accessibilityLiveRegion="polite" style={styles.error}>{error === 'read'
        ? (zh ? '读取失败，请重试或重新选择开关状态。' : 'Could not load. Retry or choose On or Off again.')
        : (zh ? '保存失败，设置未更改，请重新选择后重试。' : 'Could not save. Your setting is unchanged; choose again to retry.')}</Text>
      {error === 'read' && <TouchableOpacity accessibilityRole="button" accessibilityLabel={zh ? '重试读取单手模式' : 'Retry loading one-handed mode'} disabled={loading || saving} onPress={() => setReadAttempt((attempt) => attempt + 1)} style={styles.retry}><Text style={styles.retryText}>{zh ? '重试' : 'Retry'}</Text></TouchableOpacity>}
    </View>}
  </View>;
}

const createStyles = (colors: ThemePalette) => StyleSheet.create({
  container: { borderBottomWidth: 1, borderBottomColor: colors.border },
  row: { minHeight: 58, paddingHorizontal: spacing.lg, flexDirection: 'row', alignItems: 'center' },
  copy: { flex: 1, paddingRight: spacing.sm },
  title: { color: colors.foreground, fontSize: typography.sizes.base, fontWeight: typography.weights.medium },
  indicator: { marginRight: spacing.sm },
  ...createSegmentedControlStyles(colors),
  errorRow: { paddingHorizontal: spacing.lg, paddingBottom: spacing.sm, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  error: { flex: 1, color: colors.error, fontSize: typography.sizes.xs, lineHeight: 18 },
  retry: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  retryText: { color: colors.primary, fontSize: typography.sizes.sm },
});
