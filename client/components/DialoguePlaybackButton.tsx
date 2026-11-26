import { ActivityIndicator, StyleSheet, TouchableOpacity, type StyleProp, type ViewStyle } from 'react-native';
import { useAppTheme, useThemeStyles } from './AppThemeProvider';
import { borderRadius, type ThemePalette } from '../theme';
import { PlaybackIcon } from './PlaybackIcon';

export function DialoguePlaybackButton({
  isPlaying,
  loading = false,
  disabled = false,
  source = 'recording',
  accessibilityLabel,
  onPress,
  style,
}: {
  isPlaying: boolean;
  loading?: boolean;
  disabled?: boolean;
  source?: 'recording' | 'speech';
  accessibilityLabel: string;
  onPress: () => void;
  style?: StyleProp<ViewStyle>;
}) {
  const styles = useThemeStyles(createStyles);
  const { colors } = useAppTheme();

  return <TouchableOpacity
    accessibilityRole="button"
    accessibilityLabel={accessibilityLabel}
    accessibilityState={{ disabled: loading || disabled, busy: loading }}
    disabled={loading || disabled}
    hitSlop={8}
    onPress={onPress}
    style={[styles.button, isPlaying && styles.buttonActive, disabled && styles.disabled, style]}
  >{loading
    ? <ActivityIndicator size="small" color={colors.primary} />
    : <PlaybackIcon state={isPlaying ? 'stop' : source === 'speech' ? 'speech' : 'play'} size={12} color={isPlaying ? colors.primaryDark : colors.mutedForeground} />}
  </TouchableOpacity>;
}

const createStyles = (colors: ThemePalette) => StyleSheet.create({
  button: { width: 30, height: 30, flexShrink: 0, alignItems: 'center', justifyContent: 'center', borderRadius: borderRadius.full, backgroundColor: colors.muted, borderWidth: 1, borderColor: colors.border },
  buttonActive: { backgroundColor: colors.primarySoft, borderColor: colors.primary },
  disabled: { opacity: 0.45 },
});
