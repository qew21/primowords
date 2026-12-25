import { useThemeStyles } from '../components/AppThemeProvider';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { StatsPanel } from '../components/StatsPanel';
import { type ThemePalette } from '../theme';
import { useSafeBack } from '../hooks/useSafeBack';
import { useRouter } from 'expo-router';

export default function StatsScreen() {
  const goBack = useSafeBack(undefined, '/settings');
  const styles = useThemeStyles(createStyles);
  const router = useRouter();

  const insets = useSafeAreaInsets();

  return (
    <View style={[styles.screen, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
      <StatsPanel mode="page" onClose={goBack} onStudy={() => router.navigate('/main')} />
    </View>
  );
}

const createStyles = (colors: ThemePalette) => StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
  },
});
