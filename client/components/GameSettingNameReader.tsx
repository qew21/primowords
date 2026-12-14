import { useAppPreferences } from '../lib/app-preferences';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import { gameSettingLabels } from './game-labels';
import type { GameSettingEntry } from '../types/genshin';
import { spacing, surfaceRadius, typography, type ThemePalette } from '../theme';
import { useAppTheme, useThemeStyles } from './AppThemeProvider';

export function GameSettingNameReader({ header, entry, japaneseEnabled, onBack }: {
  header: React.ReactElement; entry: GameSettingEntry; japaneseEnabled: boolean; onBack: () => boolean;
}) {
  const styles = useThemeStyles(createStyles);
  const { colors } = useAppTheme();
  const { locale } = useAppPreferences();
  const english = locale === 'en';
  return <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
    {header}
    <View style={styles.toolbar}><TouchableOpacity accessibilityRole="button" onPress={onBack} style={styles.back}><Feather name="arrow-left" size={19} color={colors.primaryDark} /><Text style={styles.backText}>{english ? 'Back to list' : '返回列表'}</Text></TouchableOpacity></View>
    <View style={styles.card}>
      <Text style={styles.badge}>{gameSettingLabels[locale][entry.category]} · {english ? 'Names' : '名称对照'}</Text>
      <Text style={styles.label}>简体中文</Text><Text selectable style={styles.value}>{entry.zh}</Text>
      <Text style={styles.label}>English</Text><Text selectable style={styles.value}>{entry.en}</Text>
      {japaneseEnabled && entry.ja ? <><Text style={styles.label}>日本語</Text><Text selectable style={styles.value}>{entry.ja}</Text></> : null}
      {entry.meta ? <Text style={styles.meta}>{entry.meta}</Text> : null}
    </View>
  </ScrollView>;
}
const createStyles = (colors: ThemePalette) => StyleSheet.create({
  content: { padding: spacing.md, gap: spacing.md, paddingBottom: spacing.xl },
  toolbar: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  back: { flexDirection: 'row', gap: spacing.sm, minHeight: 44, alignItems: 'center' },
  backText: { color: colors.primaryDark, fontSize: typography.sizes.sm },
  card: { padding: spacing.lg, borderRadius: surfaceRadius.card, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  badge: { color: colors.primaryDark, fontSize: typography.sizes.xs },
  label: { color: colors.mutedForeground, fontSize: 11, marginTop: spacing.lg, marginBottom: spacing.xs },
  value: { color: colors.foreground, fontSize: typography.sizes.lg, lineHeight: 27, fontWeight: '600' },
  meta: { color: colors.primaryDark, fontSize: typography.sizes.xs, marginTop: spacing.md },
});
