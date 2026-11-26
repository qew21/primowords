import { StyleSheet, Text, TouchableOpacity } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useAppTheme, useThemeStyles } from './AppThemeProvider';
import { borderRadius, spacing, typography, type ThemePalette } from '../theme';

export function PlaybackFollowButton({ onPress, label = '回到当前播放' }: { onPress: () => void; label?: string }) {
  const styles = useThemeStyles(createStyles);
  const { colors } = useAppTheme();
  return <TouchableOpacity accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={styles.button}>
    <Ionicons name="locate-outline" size={15} color={colors.primaryDark} accessible={false} />
    <Text numberOfLines={1} style={styles.label}>{label}</Text>
  </TouchableOpacity>;
}

const createStyles = (colors: ThemePalette) => StyleSheet.create({
  button: { minHeight: 32, flexShrink: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.xs, paddingHorizontal: spacing.sm, paddingVertical: spacing.xs, borderRadius: borderRadius.full, backgroundColor: colors.primarySoft },
  label: { flexShrink: 1, color: colors.primaryDark, fontSize: typography.sizes.xs, fontWeight: typography.weights.semibold },
});
