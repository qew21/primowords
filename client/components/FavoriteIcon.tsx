import { ActivityIndicator, StyleSheet, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useAppTheme } from './AppThemeProvider';

/** Shared visual state; the enclosing button owns its action and accessibility. */
export function FavoriteIcon({ selected, loading = false, size = 18, diameter = 30 }: {
  selected: boolean;
  loading?: boolean;
  size?: number;
  diameter?: number;
}) {
  const { colors } = useAppTheme();
  const color = selected ? colors.warning : colors.primary;

  return <View accessible={false} pointerEvents="none" style={[styles.badge, {
    width: diameter,
    height: diameter,
    borderRadius: diameter / 2,
    backgroundColor: selected ? colors.warningLight : 'transparent',
  }]}>
    {loading ? <ActivityIndicator size="small" color={color} />
      : <Ionicons name={selected ? 'star' : 'star-outline'} size={size} color={color} />}
  </View>;
}

const styles = StyleSheet.create({
  badge: { flexShrink: 0, alignItems: 'center', justifyContent: 'center' },
});
