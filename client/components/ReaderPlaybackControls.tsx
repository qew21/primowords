import type { ReactNode } from 'react';
import { ActivityIndicator, Modal, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { borderRadius, shadows, spacing, surfaceRadius, typography, type ThemePalette } from '../theme';
import { useAppTheme, useThemeStyles } from './AppThemeProvider';
import { PlaybackIcon } from './PlaybackIcon';
import { ReaderControlIcon } from './ReaderControlIcon';

export function ReaderHeader({ onBack, backLabel, title, meta, children }: {
  onBack: () => void; backLabel: string; title?: string; meta?: string; children?: ReactNode;
}) {
  const styles = useThemeStyles(createStyles);
  const { colors } = useAppTheme();
  return <View style={styles.detailTopBar}>
    <TouchableOpacity accessibilityRole="button" accessibilityLabel={backLabel} onPress={onBack} style={styles.backButton}>
      <ReaderControlIcon kind="back" size={24} color={colors.foreground} />
    </TouchableOpacity>
    {title !== undefined && <View style={styles.detailTopText}>
      <Text maxFontSizeMultiplier={1.15} style={styles.detailTopTitle} numberOfLines={1}>{title}</Text>
      {!!meta && <Text maxFontSizeMultiplier={1.15} style={styles.detailTopMeta} numberOfLines={1}>{meta}</Text>}
    </View>}
    {children}
  </View>;
}

export function ReaderPlayButton({ label, accessibilityLabel, onPress }: {
  label: string;
  accessibilityLabel: string;
  onPress: () => void;
}) {
  const styles = useThemeStyles(createStyles);
  return <View style={styles.autoPlayControls}>
    <TouchableOpacity accessibilityRole="button" accessibilityLabel={accessibilityLabel} onPress={onPress} style={styles.detailPlayButton}>
      <PlaybackIcon state="play" size={11} color="#fff" />
      <Text style={styles.detailPlayButtonText}>{label}</Text>
    </TouchableOpacity>
  </View>;
}

export function ReaderPlaybackDock<Mode extends string>({ language, options, onLanguage, children }: {
  language: Mode;
  options: readonly { mode: Mode; label: string }[];
  onLanguage: (mode: Mode) => void;
  children?: ReactNode;
}) {
  const styles = useThemeStyles(createStyles);
  return <View style={styles.readerDock}>
    {!!options.length && <View style={styles.readerLanguage}>
      {options.map(({ mode, label }) => {
        const active = mode === language;
        return <TouchableOpacity
          key={mode}
          accessibilityRole="button"
          accessibilityState={{ selected: active }}
          onPress={() => onLanguage(mode)}
          activeOpacity={0.85}
          style={[styles.segmentButton, active && styles.segmentButtonActive]}
        >
          <Text style={[styles.segmentText, active && styles.segmentTextActive]}>{label}</Text>
        </TouchableOpacity>;
      })}
    </View>}
    <View style={styles.readerDockActions}>{children}</View>
  </View>;
}

export function ReaderDockButton({ label, onPress }: { label: string; onPress: () => void }) {
  const styles = useThemeStyles(createStyles);
  return <TouchableOpacity accessibilityRole="button" onPress={onPress} style={styles.readerDockButton}>
    <Text style={styles.readerDockButtonText}>{label}</Text>
  </TouchableOpacity>;
}

export type ReaderAudioPlayerProps = {
  title: string;
  meta: string;
  progress: number;
  playbackRate: number;
  isPlaying: boolean;
  loading: boolean;
  previousDisabled: boolean;
  nextDisabled: boolean;
  onPrevious: () => void;
  onToggle: () => void;
  onNext: () => void;
  onSpeed: () => void;
  onClose: () => void;
};

export function ReaderAudioPlayer({
  title, meta, progress, playbackRate, isPlaying, loading, previousDisabled, nextDisabled,
  onPrevious, onToggle, onNext, onSpeed, onClose,
}: ReaderAudioPlayerProps) {
  const styles = useThemeStyles(createStyles);
  const { colors } = useAppTheme();
  return <View style={styles.player}>
    <View style={styles.playerProgressTrack}>
      <View style={[styles.playerProgress, { width: `${progress * 100}%` }]} />
    </View>
    <View style={styles.playerBody}>
      <View style={styles.playerText}>
        <Text maxFontSizeMultiplier={1.15} style={styles.playerTitle} numberOfLines={1}>{title}</Text>
        <Text maxFontSizeMultiplier={1.15} numberOfLines={1} style={styles.playerMeta}>{meta}</Text>
      </View>
      <View style={styles.playerControls}>
        <TouchableOpacity
          accessibilityRole="button" accessibilityLabel="上一个播放项" disabled={previousDisabled}
          onPress={onPrevious} style={[styles.playerSkip, previousDisabled && styles.playerDisabled]}
        >
          <PlaybackIcon state="previous" size={10} color={colors.foreground} />
        </TouchableOpacity>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="播放速度" onPress={onSpeed} style={styles.playerRate}>
          <Text style={styles.playerRateText}>{playbackRate}×</Text>
        </TouchableOpacity>
        <TouchableOpacity
          accessibilityRole="button" accessibilityLabel={isPlaying ? '暂停' : '继续'}
          disabled={loading} onPress={onToggle} style={styles.playerToggle}
        >
          {loading ? <ActivityIndicator size="small" color="#fff" /> : <PlaybackIcon state={isPlaying ? 'pause' : 'play'} size={13} color="#fff" />}
        </TouchableOpacity>
        <TouchableOpacity
          accessibilityRole="button" accessibilityLabel="下一个播放项" disabled={nextDisabled}
          onPress={onNext} style={[styles.playerSkip, nextDisabled && styles.playerDisabled]}
        >
          <PlaybackIcon state="next" size={10} color={colors.foreground} />
        </TouchableOpacity>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="关闭播放器" onPress={onClose} style={styles.playerClose}>
          <PlaybackIcon state="close" size={12} color={colors.mutedForeground} />
        </TouchableOpacity>
      </View>
    </View>
  </View>;
}

export function ReaderSpeedModal({
  visible, playbackRate, rates, insetsBottom, locale, subtitle, rateAccessibilityLabel, onSelect, onClose,
}: {
  visible: boolean;
  playbackRate: number;
  rates: readonly number[];
  insetsBottom: number;
  locale: string;
  subtitle?: string;
  rateAccessibilityLabel?: (rate: number) => string;
  onSelect: (rate: number) => void;
  onClose: () => void;
}) {
  const styles = useThemeStyles(createStyles);
  const { colors } = useAppTheme();
  return <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
    <View style={styles.modalBackdrop}>
      <TouchableOpacity style={styles.modalDismiss} onPress={onClose} />
      <View style={[styles.speedSheet, { paddingBottom: Math.max(insetsBottom, spacing.lg) }]}>
        <View style={styles.sheetHandle} />
        <View style={styles.sheetHeader}>
          <View>
            <Text style={styles.sheetTitle}>{locale === 'zh' ? '播放速度' : 'Playback speed'}</Text>
            <Text style={styles.sheetSubtitle}>{subtitle ?? (locale === 'zh' ? '应用于连续播放和逐句播放' : 'Applies to continuous and single-line playback')}</Text>
          </View>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="关闭播放速度" onPress={onClose} style={styles.closeButton}>
            <ReaderControlIcon kind="close" size={18} color={colors.mutedForeground} />
          </TouchableOpacity>
        </View>
        <View style={styles.speedOptions}>
          {rates.map(rate => <TouchableOpacity
            key={rate}
            accessibilityRole="button"
            accessibilityState={{ selected: playbackRate === rate }}
            accessibilityLabel={rateAccessibilityLabel?.(rate) ?? (locale === 'zh' ? `设置播放速度为 ${rate} 倍` : `Set playback speed to ${rate}x`)}
            onPress={() => onSelect(rate)}
            style={[styles.speedOption, playbackRate === rate && styles.speedOptionActive]}
          >
            <Text style={[styles.speedOptionText, playbackRate === rate && styles.speedOptionTextActive]}>{rate}×</Text>
          </TouchableOpacity>)}
        </View>
      </View>
    </View>
  </Modal>;
}

const createStyles = (colors: ThemePalette) => StyleSheet.create({
  detailTopBar: { minHeight: 62, flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.md, borderBottomWidth: 1, borderBottomColor: colors.border, backgroundColor: colors.surface },
  backButton: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center', borderRadius: borderRadius.full, backgroundColor: colors.muted },
  detailTopText: { flex: 1, minWidth: 0, paddingHorizontal: spacing.md },
  detailTopTitle: { color: colors.foreground, fontSize: typography.sizes.base, fontWeight: typography.weights.bold },
  detailTopMeta: { marginTop: 2, color: colors.mutedForeground, fontSize: 10 },
  autoPlayControls: { flexShrink: 0, marginRight: spacing.sm, flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  detailPlayButton: { minHeight: 38, flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingHorizontal: spacing.md, borderRadius: borderRadius.full, backgroundColor: colors.primary },
  detailPlayButtonText: { color: '#fff', fontSize: typography.sizes.xs, fontWeight: typography.weights.bold },
  readerDock: { minHeight: 58, flexWrap: 'wrap', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, backgroundColor: colors.surface, borderTopWidth: 1, borderTopColor: colors.border },
  readerLanguage: { flexDirection: 'row', padding: 3, borderRadius: borderRadius.lg, backgroundColor: colors.muted },
  readerDockActions: { minWidth: 0, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: spacing.xs },
  readerDockButton: { minHeight: 36, justifyContent: 'center', paddingHorizontal: spacing.sm, borderRadius: borderRadius.lg, backgroundColor: colors.muted },
  readerDockButtonText: { color: colors.foreground, fontSize: 10, fontWeight: typography.weights.bold },
  segmentButton: { paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderRadius: borderRadius.sm },
  segmentButtonActive: { backgroundColor: colors.surface, ...shadows.sm },
  segmentText: { color: colors.mutedForeground, fontSize: typography.sizes.xs, fontWeight: typography.weights.bold },
  segmentTextActive: { color: colors.foreground },
  player: { backgroundColor: colors.surface, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  playerProgressTrack: { height: 3, backgroundColor: colors.muted },
  playerProgress: { height: 3, backgroundColor: colors.primary },
  playerBody: { height: 64, paddingHorizontal: spacing.md, paddingVertical: spacing.xs, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  playerText: { flex: 1, minWidth: 0 },
  playerTitle: { color: colors.foreground, fontSize: typography.sizes.sm, fontWeight: typography.weights.bold },
  playerMeta: { marginTop: 2, color: colors.mutedForeground, fontSize: 10 },
  playerControls: { minWidth: 180, flexShrink: 0, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: spacing.xs },
  playerSkip: { width: 30, height: 34, alignItems: 'center', justifyContent: 'center', borderRadius: borderRadius.full, backgroundColor: colors.muted },
  playerDisabled: { opacity: 0.32 },
  playerToggle: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center', borderRadius: borderRadius.full, backgroundColor: colors.primary },
  playerClose: { width: 26, height: 34, alignItems: 'center', justifyContent: 'center' },
  playerRate: { minWidth: 36, height: 34, paddingHorizontal: spacing.xs, alignItems: 'center', justifyContent: 'center', borderRadius: borderRadius.full, backgroundColor: colors.muted },
  playerRateText: { color: colors.primaryDark, fontSize: 10, fontWeight: typography.weights.bold },
  modalBackdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: '#0f172a66' },
  modalDismiss: { flex: 1 },
  speedSheet: { paddingHorizontal: spacing.lg, borderTopLeftRadius: surfaceRadius.sheet, borderTopRightRadius: surfaceRadius.sheet, backgroundColor: colors.surface },
  speedOptions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: spacing.sm, paddingVertical: spacing.md },
  speedOption: { flexGrow: 0, flexBasis: '21%', minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: borderRadius.lg, backgroundColor: colors.muted, borderWidth: 1, borderColor: colors.border },
  speedOptionActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  speedOptionText: { color: colors.mutedForeground, fontSize: typography.sizes.sm, fontWeight: typography.weights.bold },
  speedOptionTextActive: { color: '#fff' },
  sheetHandle: { alignSelf: 'center', width: 42, height: 4, marginVertical: spacing.sm, borderRadius: borderRadius.full, backgroundColor: colors.border },
  sheetHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: spacing.md },
  sheetTitle: { color: colors.foreground, fontSize: typography.sizes.xl, fontWeight: typography.weights.bold },
  sheetSubtitle: { marginTop: 2, color: colors.mutedForeground, fontSize: typography.sizes.xs },
  closeButton: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center', borderRadius: borderRadius.full, backgroundColor: colors.muted },
});
