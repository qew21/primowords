import { updateWebDesktopPreferences, useDesktopWeb, useWebDesktopPreferences } from '../lib/web-desktop';
import { useThemeStyles, useAppTheme } from './AppThemeProvider';
import { Alert, Platform, Text, TouchableOpacity, View, StyleSheet } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { spacing, typography, type ThemePalette } from '../theme';

type NavKey = 'study' | 'quests' | 'stats' | 'settings';

const items: Array<{ key: NavKey; label: string; icon: 'book-outline' | 'game-controller-outline' | 'stats-chart-outline' | 'person-outline'; route: '/main' | '/quests' | '/stats' | '/settings' }> = [
  { key: 'study', label: '学习', icon: 'book-outline', route: '/main' },
  { key: 'quests', label: '游戏', icon: 'game-controller-outline', route: '/quests' },
  { key: 'stats', label: '数据', icon: 'stats-chart-outline', route: '/stats' },
  { key: 'settings', label: '我的', icon: 'person-outline', route: '/settings' },
];

export function AppBottomNav({ active }: { active: NavKey }) {
  const styles = useThemeStyles(createStyles);
  const { colors } = useAppTheme();

  const router = useRouter();
  const insets = useSafeAreaInsets();
  const desktop = useDesktopWeb();
  const { navigation } = useWebDesktopPreferences();
  const toggleLabel = navigation ? '隐藏主导航' : '显示主导航';
  const toggle = desktop ? <TouchableOpacity accessibilityRole="button" accessibilityLabel={toggleLabel}
    onPress={() => {
      try { updateWebDesktopPreferences({ navigation: !navigation }); }
      catch { Alert.alert('无法保存浏览器偏好'); }
    }} style={styles.toggle}><Ionicons name={navigation ? 'chevron-down-outline' : 'chevron-up-outline'} size={18} color={colors.foreground} /><Text style={styles.label}>{toggleLabel}</Text></TouchableOpacity> : null;
  if (desktop && !navigation) return <View style={styles.collapsed}>{toggle}</View>;
  return (
    // Own the bottom inset so the same surface continues behind the gesture bar.
    <View style={styles.shell}>
      <View style={[styles.items, { paddingBottom: insets.bottom + spacing.xs }]}>
        {items.map((item) => {
          const selected = item.key === active;
          return (
            <TouchableOpacity
              key={item.key}
              accessibilityRole={(Platform.OS as string) === 'harmony' ? 'button' : 'tab'}
              accessibilityLabel={item.label}
              accessibilityState={{ selected }}
              onPress={() => selected ? undefined : router.navigate(item.route)}
              activeOpacity={1}
              style={styles.item}
            >
              <Ionicons name={item.icon} size={24} color={selected ? colors.primary : colors.mutedForeground} accessible={false} />
              <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={[styles.label, selected && styles.labelActive]}>{item.label}</Text>
            </TouchableOpacity>
          );
        })}
        {toggle}
      </View>
    </View>
  );
}

const createStyles = (colors: ThemePalette) => StyleSheet.create({
  collapsed: { alignItems: 'flex-end', paddingHorizontal: spacing.md, backgroundColor: colors.surface },
  toggle: { flexDirection: 'row', gap: spacing.xs, alignItems: 'center', paddingHorizontal: spacing.sm, minHeight: 36 },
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
