import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useThemeStyles } from './AppThemeProvider';
import { borderRadius, layoutSpacing, spacing, surfaceRadius, typography, type ThemePalette } from '../theme';

export function QuestStep({ index, highlighted, children }: { index: number; highlighted?: boolean; children: ReactNode }) {
  const styles = useThemeStyles(createStyles);
  return <View style={[styles.row, highlighted && styles.highlighted]}>
    <View style={styles.number}><Text style={styles.numberText}>{index + 1}</Text></View>
    <View style={styles.body}>{children}</View>
  </View>;
}

const createStyles = (colors: ThemePalette) => StyleSheet.create({
  row: { flexDirection: 'row', gap: layoutSpacing.card, padding: spacing.md, borderRadius: surfaceRadius.card,
    backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  highlighted: { backgroundColor: colors.warningLight, borderColor: colors.warning },
  number: { width: 32, height: 32, borderRadius: borderRadius.full, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primarySoft },
  numberText: { color: colors.primaryDark, fontSize: typography.sizes.xs, fontWeight: typography.weights.bold },
  body: { flex: 1, paddingTop: spacing.xs },
});
