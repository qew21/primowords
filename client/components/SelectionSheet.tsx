import { useOptionalAppPreferences } from '../lib/app-preferences';
import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View, type StyleProp, type ViewStyle } from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppTheme, useThemeStyles } from './AppThemeProvider';
import { borderRadius, shadows, spacing, surfaceRadius, typography, type ThemePalette } from '../theme';

export function SelectionSheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const styles = useThemeStyles(createStyles);
  const { colors } = useAppTheme();
  const insets = useSafeAreaInsets();
  const closeLabel = useOptionalAppPreferences()?.locale === 'en' ? `Close ${title}` : `关闭${title}`;
  return <View style={styles.root}>
    <TouchableOpacity accessibilityRole="button" accessibilityLabel={closeLabel} activeOpacity={1} onPress={onClose} style={styles.scrim} />
    <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, spacing.md) }]}>
      <View style={styles.handle} />
      <View style={styles.heading}>
        <Text style={styles.title}>{title}</Text>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel={closeLabel} onPress={onClose} style={styles.close}>
          <Feather name="x" size={21} color={colors.mutedForeground} />
        </TouchableOpacity>
      </View>
      <ScrollView style={styles.scroll} contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>{children}</ScrollView>
    </View>
  </View>;
}

export function SelectionOption({ title, detail, selected, onPress, style, tile = false }: {
  title: string; detail?: string; selected: boolean; onPress: () => void; style?: StyleProp<ViewStyle>; tile?: boolean;
}) {
  const styles = useThemeStyles(createStyles);
  const { colors } = useAppTheme();
  return <TouchableOpacity accessibilityRole="radio" accessibilityState={{ selected, checked: selected }} activeOpacity={0.84} onPress={onPress} style={[styles.option, tile && styles.tile, selected && styles.optionSelected, style]}>
    <View style={styles.optionTop}>
      <Text style={[styles.optionTitle, selected && styles.optionTitleSelected]}>{title}</Text>
      <View style={[styles.check, selected && styles.checkSelected]}>{selected ? <Feather name="check" size={13} color={colors.primaryForeground} /> : null}</View>
    </View>
    {detail ? <Text style={styles.detail}>{detail}</Text> : null}
  </TouchableOpacity>;
}

const createStyles = (colors: ThemePalette) => StyleSheet.create({
  root: { flex: 1, justifyContent: 'flex-end' },
  scrim: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(15, 23, 42, 0.48)' },
  sheet: { width: '100%', maxWidth: 560, maxHeight: '78%', alignSelf: 'center', paddingHorizontal: spacing.lg, paddingTop: spacing.sm, borderTopLeftRadius: surfaceRadius.sheet, borderTopRightRadius: surfaceRadius.sheet, backgroundColor: colors.surface, ...shadows.lg },
  handle: { width: 38, height: 4, alignSelf: 'center', marginBottom: spacing.md, borderRadius: borderRadius.full, backgroundColor: colors.border },
  heading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md, paddingBottom: spacing.md },
  title: { flex: 1, color: colors.foreground, fontSize: typography.sizes.xl, fontWeight: typography.weights.bold },
  close: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center', borderRadius: borderRadius.full, backgroundColor: colors.muted },
  scroll: { flexShrink: 1 },
  content: { gap: spacing.sm, paddingBottom: spacing.md },
  option: { minHeight: 64, padding: spacing.md, gap: spacing.xs, borderRadius: borderRadius.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background },
  tile: { minHeight: 84, justifyContent: 'space-between' },
  optionSelected: { borderColor: colors.primary, backgroundColor: colors.primarySoft },
  optionTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  optionTitle: { flex: 1, color: colors.foreground, fontSize: typography.sizes.base, fontWeight: typography.weights.semibold },
  optionTitleSelected: { color: colors.primaryDark },
  detail: { color: colors.mutedForeground, fontSize: typography.sizes.xs, lineHeight: 18 },
  check: { width: 20, height: 20, alignItems: 'center', justifyContent: 'center', borderRadius: borderRadius.full, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  checkSelected: { borderColor: colors.primary, backgroundColor: colors.primary },
});
