import { ReaderControlIcon } from '../components/ReaderControlIcon';
import { useState } from 'react';
import { useAppTheme, useThemeStyles } from '../components/AppThemeProvider';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { DEFAULT_APP_LOCALE, type AppLocale } from '../../shared/preferences';
import { PROFILE_HELP } from '../lib/profile-help';
import { LEARNING_HELP } from '../lib/help-content';
import { borderRadius, shadows, spacing, typography, type ThemePalette } from '../theme';
import { useSafeBack } from '../hooks/useSafeBack';

const HELP_TABS = [
  { id: 'study', title: { zh: '学习与功能', en: 'Study and features' } },
  { id: 'profile', title: { zh: '我的', en: 'My account' } },
] as const;

function firstParam(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

export default function HelpScreen() {
  const styles = useThemeStyles(createStyles);
  const { colors } = useAppTheme();

  const goBack = useSafeBack();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ locale?: string }>();
  const locale: AppLocale = firstParam(params.locale) === 'en' ? 'en' : DEFAULT_APP_LOCALE;
  const [section, setSection] = useState<'profile' | 'study'>('study');
  const showProfile = section === 'profile';

  return (
    <View style={[styles.screen, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
      <View style={styles.header}>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel={locale === 'zh' ? '返回' : 'Back'} onPress={goBack} style={styles.backButton}>
          <ReaderControlIcon kind="back" size={24} color={colors.foreground} />
        </TouchableOpacity>
        <Text style={styles.title}>{locale === 'zh' ? '使用帮助' : 'Help'}</Text>
        <View style={styles.headerSpacer} />
      </View>
      <View style={styles.tabs}>
        {HELP_TABS.map(({ id, title }) => (
          <TouchableOpacity
            key={id}
            accessibilityRole="tab"
            accessibilityState={{ selected: section === id }}
            onPress={() => setSection(id)}
            style={[styles.tab, section === id && styles.selectedTab]}
          >
            <Text style={[styles.tabLabel, section === id && styles.selectedTabLabel]}>{title[locale]}</Text>
          </TouchableOpacity>
        ))}
      </View>
      <ScrollView key={section} contentContainerStyle={styles.content}>
        {showProfile
          ? PROFILE_HELP.map(({ title, items }) => (
            <View key={title.en} style={styles.group}>
              <Text accessibilityRole="header" style={styles.groupTitle}>{title[locale]}</Text>
              <View style={styles.card}>
                {items.map(({ title: itemTitle, text }, index) => (
                  <View key={itemTitle.en} style={[styles.row, index > 0 && styles.rowDivider]}>
                    <Text style={styles.cardTitle}>{itemTitle[locale]}</Text>
                    <Text style={styles.cardText}>{text[locale]}</Text>
                  </View>
                ))}
              </View>
            </View>
          ))
          : LEARNING_HELP.map((item) => {
            const { title, text } = item[locale];
            return (
              <View key={item.id} style={[styles.card, styles.row]}>
                <Text style={styles.cardTitle}>{title}</Text>
                <Text style={styles.cardText}>{text}</Text>
              </View>
            );
          })}
      </ScrollView>
    </View>
  );
}

const createStyles = (colors: ThemePalette) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  header: { height: 58, flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.md, borderBottomWidth: 1, borderBottomColor: colors.border, backgroundColor: colors.surface },
  backButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', borderRadius: borderRadius.full },
  title: { flex: 1, color: colors.foreground, textAlign: 'center', fontSize: typography.sizes.lg, fontWeight: typography.weights.semibold },
  headerSpacer: { width: 44 },
  content: { padding: spacing.lg, paddingBottom: spacing['3xl'], gap: spacing.md },
  tabs: { flexDirection: 'row', gap: spacing.xs, marginHorizontal: spacing.lg, marginTop: spacing.md, padding: spacing.xs, borderRadius: borderRadius.lg, backgroundColor: colors.muted },
  tab: { flex: 1, minHeight: 44, padding: spacing.sm, alignItems: 'center', justifyContent: 'center', borderRadius: borderRadius.md },
  selectedTab: { backgroundColor: colors.surface, ...shadows.sm },
  tabLabel: { color: colors.mutedForeground, fontSize: typography.sizes.sm, fontWeight: typography.weights.semibold, textAlign: 'center' },
  selectedTabLabel: { color: colors.foreground },
  group: { gap: spacing.sm },
  groupTitle: { color: colors.foreground, fontSize: typography.sizes.lg, lineHeight: 26, fontWeight: typography.weights.semibold },
  card: { borderRadius: borderRadius.xl, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, ...shadows.sm },
  row: { paddingVertical: spacing.md, paddingHorizontal: spacing.lg },
  rowDivider: { borderTopWidth: 1, borderTopColor: colors.border },
  cardTitle: { color: colors.foreground, fontSize: typography.sizes.base, lineHeight: 24, fontWeight: typography.weights.semibold },
  cardText: { marginTop: spacing.xs, color: colors.mutedForeground, fontSize: typography.sizes.sm, lineHeight: 22 },
});
