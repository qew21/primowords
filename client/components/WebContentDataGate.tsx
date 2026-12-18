import { actionFailure } from '../lib/action-message';
import { useAppPreferences } from '../lib/app-preferences';
import { useEffect, useState, type ReactNode } from 'react';
import { ActivityIndicator, Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { borderRadius, spacing, typography } from '../theme';
import { useAppTheme, useThemeStyles } from './AppThemeProvider';
import { initializeWebContentStudyData } from '../lib/web-content-study-data';

type GateScope = 'lexical' | 'word-knowledge';

export function WebContentDataGate({ children, scope = 'word-knowledge' }: { children: ReactNode; scope?: GateScope }) {
  const styles = useThemeStyles(createStyles);
  const { colors } = useAppTheme();
  const english = useAppPreferences().locale === 'en';
  const [attempt, setAttempt] = useState(0);
  const [loadingAttempt, setLoadingAttempt] = useState<number | null>(null);
  const [result, setResult] = useState<{ attempt: number; scope: GateScope; error: string | null } | null>(null);

  useEffect(() => {
    if (Platform.OS !== 'web') return;
    let active = true;
    const loadingTimer = window.setTimeout(() => {
      if (active) setLoadingAttempt(attempt);
    }, 180);
    void initializeWebContentStudyData(scope).then(() => {
      if (active) setResult({ attempt, scope, error: null });
    }).catch((error: unknown) => {
      if (active) setResult({ attempt, scope, error: actionFailure(error, 'web study content') });
    });
    return () => { active = false; window.clearTimeout(loadingTimer); };
  }, [attempt, scope]);

  const currentResult = result?.attempt === attempt && result.scope === scope ? result : null;
  if (Platform.OS !== 'web' || currentResult?.error === null) return children;
  const error = currentResult?.error;
  if (!error && loadingAttempt !== attempt) return <View style={styles.container} />;
  const message = error
    ? (english ? 'Could not load study materials. Try again.' : '学习资料暂时无法加载，请重试。')
    : scope === 'lexical'
      ? (english ? 'Loading words and phrases…' : '正在准备任务释义和词组数据…')
      : (english ? 'Loading vocabulary and examples…' : '正在准备词典、例句和学习资料…');
  return <View accessibilityLiveRegion="polite" style={styles.container}>
    <View style={styles.card}>
      {error ? <Text accessibilityRole="alert" style={styles.error}>{message}</Text> : <>
        <ActivityIndicator color={colors.primary} />
        <Text style={styles.title}>{message}</Text>
      </>}
      {error ? <TouchableOpacity accessibilityRole="button" style={styles.retryButton} onPress={() => setAttempt((value) => value + 1)}>
        <Text style={styles.retryText}>{english ? 'Retry' : '重试内容加载'}</Text>
      </TouchableOpacity> : null}
    </View>
  </View>;
}

const createStyles = (colors: ReturnType<typeof useAppTheme>['colors']) => StyleSheet.create({
  container: { flex: 1, minHeight: '100%', alignItems: 'center', justifyContent: 'center', backgroundColor: colors.background, padding: spacing.xl },
  card: { width: '100%', maxWidth: 440, alignItems: 'center', gap: spacing.md, padding: spacing.xl, borderRadius: borderRadius.xl, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  title: { color: colors.foreground, fontSize: typography.sizes.base, fontWeight: typography.weights.semibold, textAlign: 'center', lineHeight: 24 },
  error: { color: colors.error, fontSize: typography.sizes.sm, textAlign: 'center', lineHeight: 22 },
  retryButton: { borderRadius: borderRadius.full, backgroundColor: colors.primary, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm },
  retryText: { color: colors.primaryForeground, fontSize: typography.sizes.sm, fontWeight: typography.weights.semibold },
});
