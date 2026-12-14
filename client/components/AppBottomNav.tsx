import { useThemeStyles, useAppTheme } from './AppThemeProvider';
import { Platform, Text, TouchableOpacity, View, StyleSheet } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { spacing, typography, type ThemePalette } from '../theme';
import { useAppPreferences } from '../lib/app-preferences';

type NavKey = 'study' | 'quests' | 'stats' | 'settings';

const items: Array<{ key: NavKey; label: string; icon: 'book-outline' | 'game-controller-outline' | 'stats-chart-outline' | 'person-outline'; route: '/main' | '/quests' | '/stats' | '/settings' }> = [
  { key: 'study', label: '学习', icon: 'book-outline', route: '/main' },
  { key: 'quests', label: '游戏', icon: 'game-controller-outline', route: '/quests' },
  { key: 'stats', label: '数据', icon: 'stats-chart-outline', route: '/stats' },
  { key: 'settings', label: '我的', icon: 'person-outline', route: '/settings' },
];

export function AppBottomNav({ active }: { active: NavKey }) {
  const { locale, wordStudyEnabled } = useAppPreferences();
  const styles = useThemeStyles(createStyles);
  const { colors } = useAppTheme();

  const router = useRouter();
  const insets = useSafeAreaInsets();
  return (
    // Own the bottom inset so the same surface continues behind the gesture bar.
    <View style={styles.shell}>
      <View style={[styles.items, { paddingBottom: insets.bottom + spacing.xs }]}>
        {items.filter(item => wordStudyEnabled || item.key === 'quests' || item.key === 'settings').map((item) => {
          const label = locale === 'zh' ? item.label : { study: 'Study', quests: 'Game', stats: 'Stats', settings: 'Me' }[item.key];
          const selected = item.key === active;
          return (
            <TouchableOpacity
              key={item.key}
              accessibilityRole={(Platform.OS as string) === 'harmony' ? 'button' : 'tab'}
              accessibilityLabel={label}
              accessibilityState={{ selected }}
              onPress={() => selected ? undefined : router.navigate(item.route)}
              activeOpacity={1}
              style={styles.item}
            >
              <Ionicons name={item.icon} size={24} color={selected ? colors.primary : colors.mutedForeground} accessible={false} />
              <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={[styles.label, selected && styles.labelActive]}>{label}</Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );
}

const createStyles = (colors: ThemePalette) => StyleSheet.create({
  shell: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  items: { flexDirection: 'row', paddingHorizontal: spacing.md, paddingTop: spacing.xs },
  item: { flex: 1, minHeight: 52, alignItems: 'center', justifyContent: 'center', gap: spacing.xs },
  label: { flexShrink: 0, fontSize: 11, lineHeight: 15, color: colors.mutedForeground, fontWeight: typography.weights.medium },
  labelActive: { color: colors.primary, fontWeight: typography.weights.semibold },
});
