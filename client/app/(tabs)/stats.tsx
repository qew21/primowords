import { useThemeStyles } from '../../components/AppThemeProvider';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { StatsPanel } from '../../components/StatsPanel';
import { type ThemePalette } from '../../theme';
import { AppBottomNav } from '../../components/AppBottomNav';
import { useTabBack } from '../../hooks/useTabBack';
import { useAppPreferences } from '../../lib/app-preferences';
import { useRouter } from 'expo-router';

export default function StatsScreen() {
  const { locale } = useAppPreferences();
  useTabBack(undefined, locale);
  const styles = useThemeStyles(createStyles);
  const router = useRouter();

  const insets = useSafeAreaInsets();

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <StatsPanel mode="page" onStudy={() => router.navigate('/main')} />
      <AppBottomNav active="stats" />
    </View>
  );
}

const createStyles = (colors: ThemePalette) => StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
  },
});
