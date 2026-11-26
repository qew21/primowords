import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { getLegalDocument, type LegalDocumentType } from '../../shared/legal';
import type { AppLocale } from '../../shared/preferences';
import { borderRadius, spacing, typography, type ThemePalette } from '../theme';
import { useThemeStyles } from './AppThemeProvider';

export function LegalDocumentView({ locale, type, onBack }: { locale: AppLocale; type: LegalDocumentType; onBack: () => void }) {
  const styles = useThemeStyles(createStyles);
  const insets = useSafeAreaInsets();
  const document = getLegalDocument(locale, type);
  return <View style={[styles.screen, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
    <View style={styles.header}>
      <TouchableOpacity accessibilityRole="button" accessibilityLabel={locale === 'zh' ? '返回' : 'Back'} onPress={onBack} style={styles.backButton}>
        <Text style={styles.backIcon}>‹</Text>
      </TouchableOpacity>
      <Text accessibilityRole="header" style={styles.title}>{document.title}</Text>
      <View style={styles.headerSpacer} />
    </View>
    <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator>
      <Text style={styles.effectiveDate}>{document.effectiveDate}</Text>
      {document.sections.map((section) => <View key={section.heading} style={styles.section}>
        <Text accessibilityRole="header" style={styles.heading}>{section.heading}</Text>
        {section.paragraphs.map((paragraph) => <Text key={paragraph} style={styles.paragraph}>{paragraph}</Text>)}
      </View>)}
    </ScrollView>
  </View>;
}

const createStyles = (colors: ThemePalette) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  header: { height: 58, flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.md, borderBottomWidth: 1, borderBottomColor: colors.border, backgroundColor: colors.surface },
  backButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', borderRadius: borderRadius.full },
  backIcon: { marginTop: -4, color: colors.foreground, fontSize: 36 },
  title: { flex: 1, color: colors.foreground, textAlign: 'center', fontSize: typography.sizes.lg, fontWeight: typography.weights.semibold },
  headerSpacer: { width: 44 },
  content: { padding: spacing.lg, paddingBottom: spacing['3xl'], alignSelf: 'center', width: '100%', maxWidth: 760 },
  effectiveDate: { marginBottom: spacing.lg, color: colors.mutedForeground, fontSize: typography.sizes.sm, lineHeight: 22 },
  section: { marginBottom: spacing.lg },
  heading: { marginBottom: spacing.sm, color: colors.foreground, fontSize: typography.sizes.lg, fontWeight: typography.weights.semibold },
  paragraph: { marginBottom: spacing.md, color: colors.foreground, fontSize: typography.sizes.base, lineHeight: 27 },
});
