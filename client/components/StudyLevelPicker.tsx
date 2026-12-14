import { useEffect, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, TouchableOpacity, useWindowDimensions, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppTheme, useThemeStyles } from './AppThemeProvider';
import { isWordLevel, STUDY_LEVEL_LABELS, STUDY_LEVELS, type AppLocale, type StudyLevel } from '../../shared/preferences';
import { borderRadius, shadows, spacing, surfaceRadius, typography, type ThemePalette } from '../theme';

export function studyLevelSummary(levels: readonly StudyLevel[], locale: AppLocale, limit = 2) {
  const names = levels.slice(0, limit).map(level => STUDY_LEVEL_LABELS[level][locale]);
  return names.join(' · ') + (levels.length > limit ? ` +${levels.length - limit}` : '');
}

export function StudyLevelPicker({ locale, levels, saving, error, onClose, onConfirm, setup = false }: {
  locale: AppLocale;
  levels: readonly StudyLevel[];
  saving: boolean;
  error?: string | null;
  onClose: () => void;
  onConfirm: (levels: StudyLevel[]) => void;
  setup?: boolean;
}) {
  const { colors } = useAppTheme();
  const styles = useThemeStyles(createStyles);
  const insets = useSafeAreaInsets();
  const { width, fontScale } = useWindowDimensions();
  const zh = locale === 'zh';
  const [draft, setDraft] = useState(() => [...levels]);
  const [counts, setCounts] = useState<Record<StudyLevel, number> | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const disabled = saving || !draft.length || !counts;
  const closeLabel = zh ? '关闭学习范围选择' : 'Close study level selection';
  const done = setup ? (zh ? '确定' : 'Apply') : (zh ? '完成' : 'Done');
  const format = (count: number) => count.toLocaleString(zh ? 'zh-CN' : 'en-US');

  useEffect(() => {
    let active = true;
    void import('../lib/study-level-counts').then(module => module.loadStudyLevelCounts()).then(result => {
      if (active) setCounts(result);
    }).catch((caught: unknown) => {
      if (active) setFailure(caught instanceof Error ? caught.message : String(caught));
    });
    return () => { active = false; };
  }, [attempt]);

  return <Modal visible transparent animationType="slide" onRequestClose={() => { if (!saving) onClose(); }}>
    <View style={styles.levelPickerBackdrop}>
      <Pressable accessible={false} disabled={saving} onPress={onClose} style={StyleSheet.absoluteFillObject} />
      <View style={[styles.levelPickerSheet, { paddingBottom: Math.max(insets.bottom, spacing.md) }]}>
        <View style={styles.sheetHandle} />
        <View style={styles.levelPickerHeader}>
          <View style={styles.levelPickerHeadingCopy}>
            <Text style={styles.levelPickerEyebrow}>{zh ? '学习计划' : 'YOUR STUDY PLAN'}</Text>
            <Text accessibilityRole="header" style={styles.levelPickerTitle}>{zh ? '选择学习范围' : 'Choose study levels'}</Text>
          </View>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel={closeLabel} disabled={saving}
            onPress={onClose} style={styles.levelPickerClose}>
            <Ionicons name="close" size={21} color={colors.mutedForeground} />
          </TouchableOpacity>
        </View>
        <ScrollView style={styles.levelPickerScroll} contentContainerStyle={styles.levelPickerContent}>
          <Text style={styles.levelPickerSubtitle}>
            {zh ? '单词和词组一起学，词组的每日新学量单独计算。' : 'Words and Genshin phrases share a queue. Phrases have a separate daily goal.'}
          </Text>
          {failure !== null ? <View style={styles.status}>
            <Text accessibilityRole="alert" style={styles.error}>{zh ? '学习范围读取失败' : 'Could not load study levels'} · {failure}</Text>
            <TouchableOpacity accessibilityRole="button" accessibilityLabel={zh ? '重试' : 'Retry'}
              onPress={() => { setFailure(null); setAttempt(value => value + 1); }}>
              <Text style={styles.retry}>{zh ? '重试' : 'Retry'}</Text>
            </TouchableOpacity>
          </View> : !counts ? <ActivityIndicator style={styles.status} color={colors.primary}
            accessibilityLabel={zh ? '正在读取学习范围' : 'Loading study levels'} /> : <>
            <View style={styles.levelSummaryCard}>
              {width / fontScale >= 350 && <View style={styles.levelSummaryIcon}>
                <Ionicons name="library-outline" size={21} color={colors.primary} />
              </View>}
              <View style={styles.levelSummaryCopy}>
                <Text style={styles.levelSummaryTitle}>
                  {zh ? `已选择 ${draft.length} 个级别` : `${draft.length} ${draft.length === 1 ? 'level' : 'levels'} selected`}
                </Text>
                {!!draft.length && <Text numberOfLines={2} style={styles.levelSummaryLabels}>{studyLevelSummary(draft, locale, 3)}</Text>}
              </View>
              <View style={styles.levelSummaryCount}>
                <Text style={styles.levelSummaryNumber}>{format(draft.reduce((total, level) => total + counts[level], 0))}</Text>
                <Text style={styles.levelSummaryCountLabel}>{zh ? '个学习条目' : 'items'}</Text>
              </View>
            </View>
            <Text style={styles.levelGridTitle}>{zh ? '可选级别 · 可多选' : 'SELECT ONE OR MORE LEVELS'}</Text>
            <View style={styles.levelGrid}>
              {STUDY_LEVELS.map(level => {
                const selected = draft.includes(level);
                const name = STUDY_LEVEL_LABELS[level][locale];
                const count = counts[level];
                const unit = isWordLevel(level)
                  ? (zh ? '个词条' : count === 1 ? 'word' : 'words')
                  : (zh ? '个词组' : count === 1 ? 'phrase' : 'phrases');
                const amount = `${format(count)} ${unit}`;
                return <TouchableOpacity key={level} accessibilityRole="checkbox" accessibilityLabel={name}
                  accessibilityHint={amount} aria-checked={selected} accessibilityState={{ checked: selected, disabled: saving }}
                  disabled={saving} onPress={() => setDraft(previous => STUDY_LEVELS.filter(item =>
                    item === level ? !previous.includes(item) : previous.includes(item)))}
                  style={[styles.levelTile, width / fontScale < 320 && styles.fullWidth,
                    selected && styles.levelTileSelected, saving && styles.levelTileDisabled]}>
                  <View style={styles.levelTileTop}>
                    <Text style={[styles.levelTileName, selected && styles.levelTileNameSelected]}>
                      {zh || isWordLevel(level) ? name : name.replace('Phrases ', 'Phrases\u00a0')}
                    </Text>
                    <View style={[styles.levelCheck, selected && styles.levelCheckSelected]}>
                      {selected && <Ionicons name="checkmark" size={14} color={colors.primaryForeground} />}
                    </View>
                  </View>
                  <Text style={[styles.levelTileCount, selected && styles.levelTileCountSelected]}>{amount}</Text>
                </TouchableOpacity>;
              })}
            </View>
          </>}
        </ScrollView>
        {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
        <View style={styles.levelPickerFooter}>
          {!draft.length ? <Text accessibilityRole="alert" style={[styles.levelPickerFootnote, styles.error]}>
            {zh ? '请至少选择一个级别。' : 'Select at least one level.'}
          </Text> : <Text style={styles.levelPickerFootnote}>
            {setup ? (zh ? '点「开始使用」后保存' : 'Saved when you tap Get started.')
              : (zh ? '点完成保存，关闭则放弃修改' : 'Tap Done to save. Close to discard changes.')}
          </Text>}
          <TouchableOpacity accessibilityRole="button" accessibilityLabel={done} accessibilityState={{ disabled }}
            disabled={disabled} onPress={() => { if (!disabled) onConfirm(draft); }}
            style={[styles.levelPickerDone, disabled && styles.levelTileDisabled]}>
            <Text style={styles.levelPickerDoneText}>{saving ? (zh ? '保存中…' : 'Saving…') : done}</Text>
          </TouchableOpacity>
        </View>
      </View>
    </View>
  </Modal>;
}

const createStyles = (colors: ThemePalette) => StyleSheet.create({
  status: { minHeight: 150, alignItems: 'center', justifyContent: 'center', gap: spacing.md },
  error: { color: colors.error, fontSize: typography.sizes.sm },
  retry: { color: colors.primary, padding: spacing.md, fontWeight: typography.weights.semibold },
  fullWidth: { width: '100%' },
  levelPickerBackdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(15, 23, 42, 0.48)' },
  levelPickerSheet: { width: '100%', maxWidth: 560, maxHeight: '92%', alignSelf: 'center', paddingHorizontal: spacing.lg, paddingTop: spacing.sm, borderTopLeftRadius: surfaceRadius.sheet, borderTopRightRadius: surfaceRadius.sheet, backgroundColor: colors.surface, ...shadows.lg },
  sheetHandle: { width: 38, height: 4, alignSelf: 'center', marginBottom: spacing.md, borderRadius: borderRadius.full, backgroundColor: colors.border },
  levelPickerHeader: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: spacing.md },
  levelPickerHeadingCopy: { flex: 1 },
  levelPickerEyebrow: { color: colors.primary, fontSize: typography.sizes.xs, fontWeight: typography.weights.bold, letterSpacing: 1 },
  levelPickerTitle: { marginTop: spacing.xs, color: colors.foreground, fontSize: typography.sizes['2xl'], lineHeight: 30, fontWeight: typography.weights.bold },
  levelPickerSubtitle: { marginTop: spacing.xs, color: colors.mutedForeground, fontSize: typography.sizes.sm, lineHeight: 20 },
  levelPickerClose: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center', borderRadius: borderRadius.full, backgroundColor: colors.muted },
  levelSummaryCard: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: spacing.md, padding: spacing.md, borderRadius: borderRadius.lg, backgroundColor: colors.muted },
  levelSummaryIcon: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center', borderRadius: borderRadius.md, backgroundColor: colors.primarySoft },
  levelSummaryCopy: { flex: 1, minWidth: 0 },
  levelSummaryTitle: { color: colors.foreground, fontSize: typography.sizes.sm, fontWeight: typography.weights.semibold },
  levelSummaryLabels: { marginTop: 3, color: colors.mutedForeground, fontSize: typography.sizes.xs },
  levelSummaryCount: { alignItems: 'flex-end' },
  levelSummaryNumber: { color: colors.primary, fontSize: typography.sizes.lg, fontWeight: typography.weights.bold },
  levelSummaryCountLabel: { marginTop: 1, color: colors.mutedForeground, fontSize: 10 },
  levelPickerScroll: { flexShrink: 1 },
  levelPickerContent: { paddingBottom: spacing.md },
  levelGridTitle: { marginTop: spacing.md, marginBottom: spacing.sm, color: colors.mutedForeground, fontSize: typography.sizes.xs, fontWeight: typography.weights.semibold, letterSpacing: 0.5 },
  levelGrid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: spacing.sm },
  levelTile: { width: '48.5%', minHeight: 74, justifyContent: 'space-between', padding: spacing.md, borderWidth: 1, borderColor: colors.border, borderRadius: borderRadius.lg, backgroundColor: colors.background },
  levelTileSelected: { borderColor: colors.primary, backgroundColor: colors.primarySoft },
  levelTileDisabled: { opacity: 0.65 },
  levelTileTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.xs },
  levelTileName: { flex: 1, flexWrap: 'wrap', color: colors.foreground, fontSize: typography.sizes.base, fontWeight: typography.weights.semibold },
  levelTileNameSelected: { color: colors.primary },
  levelCheck: { width: 20, height: 20, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.border, borderRadius: borderRadius.full, backgroundColor: colors.surface },
  levelCheckSelected: { borderColor: colors.primary, backgroundColor: colors.primary },
  levelTileCount: { marginTop: spacing.sm, color: colors.mutedForeground, fontSize: typography.sizes.xs },
  levelTileCountSelected: { color: colors.primary },
  levelPickerFooter: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md, paddingTop: spacing.md, borderTopWidth: 1, borderTopColor: colors.border },
  levelPickerFootnote: { flex: 1, color: colors.mutedForeground, fontSize: typography.sizes.xs },
  levelPickerDone: { minWidth: 112, minHeight: 46, alignItems: 'center', justifyContent: 'center', borderRadius: borderRadius.md, backgroundColor: colors.primary },
  levelPickerDoneText: { color: colors.primaryForeground, fontSize: typography.sizes.base, fontWeight: typography.weights.semibold },
});
