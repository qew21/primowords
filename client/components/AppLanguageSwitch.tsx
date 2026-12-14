import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { APP_LOCALES, type AppLocale } from '../../shared/preferences';
import { createSegmentedControlStyles, type ThemePalette } from '../theme';
import { useThemeStyles } from './AppThemeProvider';

export function AppLanguageSwitch({ locale, disabled, onChange, prominent = false }: {
  locale: AppLocale;
  disabled: boolean;
  onChange: (language: AppLocale) => void;
  prominent?: boolean;
}) {
  const styles = useThemeStyles(createStyles);
  return <View style={styles.segment} accessibilityRole="radiogroup" accessibilityLabel={locale === 'zh' ? '界面语言' : 'App language'}>
    {APP_LOCALES.map(language => {
      const label = language === 'zh' ? '中文' : 'English';
      const checked = locale === language;
      return <TouchableOpacity key={language} accessibilityRole="radio" accessibilityLabel={label}
        accessibilityLanguage={language === 'zh' ? 'zh-CN' : 'en'}
        aria-checked={checked} accessibilityState={{ checked, disabled }} disabled={disabled}
        onPress={() => { if (!checked) onChange(language); }}
        style={[styles.segmentButton, prominent && styles.largeButton, checked && styles.segmentButtonActive]}>
        <Text style={[styles.segmentText, prominent && styles.largeText, checked && styles.segmentTextActive]}>{label}</Text>
      </TouchableOpacity>;
    })}
  </View>;
}

const createStyles = (colors: ThemePalette) => StyleSheet.create({
  ...createSegmentedControlStyles(colors),
  largeButton: { minWidth: 59, minHeight: 38, paddingHorizontal: 11 },
  largeText: { fontSize: 14 },
});
