import { useThemeStyles, useAppTheme } from '../components/AppThemeProvider';
import { useEffect, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { View, ActivityIndicator, StyleSheet, Animated, Text, Platform, ScrollView, TouchableOpacity } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { requireOptionalNativeModule } from 'expo-modules-core';
import { getStoredUser, restoreAuthentication } from '../lib/api';
import { recordAppLog } from '../lib/app-logger';
import { readStudyPreferencesCache } from '../lib/study-preferences-cache';
import { getQuestOfflineStatus } from '../lib/quest-content-store';
import { initializeBundledWordAudio } from '../lib/bundled-word-audio.generated';
import { initializeQuestAudioAvailability } from '../lib/quest-audio-availability';
import { initializePlaybackAudioMode } from '../lib/playback-audio-mode';
import { englishStartupMessage, INITIAL_STARTUP_PROGRESS, STARTUP_STEPS, questStartupProgress, type StartupProgress } from '../lib/startup-progress';
import { yieldToStartupUi } from '../lib/startup-yield';
import { nextStartupHelp } from '../lib/help-content';
import { spacing, borderRadius, typography, animations, type ThemePalette } from '../theme';
import siteConfig from '../../shared/public-site-config.json';

const STARTUP_HELP_KEY = 'startupHelp:lastShown:v1';

export default function Index() {
  const styles = useThemeStyles(createStyles);
  const { colors } = useAppTheme();

  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [help, setHelp] = useState<ReturnType<typeof nextStartupHelp> | null>(null);
  const recordedHelp = useRef(false);
  const [fadeAnim] = useState(() => new Animated.Value(0));
  const [scaleAnim] = useState(() => new Animated.Value(0.8));
  const [progress, setProgress] = useState<StartupProgress>(INITIAL_STARTUP_PROGRESS);
  const [startupError, setStartupError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  const [en, setEn] = useState(false);
  const steps = en ? ['Startup', 'Quests', 'Ready'] : STARTUP_STEPS;

  useEffect(() => {
    if (startupError) return;
    const startedAt = Date.now();
    const timer = setInterval(() => setElapsedSeconds(Math.floor((Date.now() - startedAt) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [attempt, startupError]);

  useEffect(() => {
    // Entry animation
    Animated.parallel([
      Animated.timing(fadeAnim, {
        toValue: 1,
        duration: animations.normal,
        useNativeDriver: true,
      }),
      Animated.spring(scaleAnim, {
        toValue: 1,
        friction: 8,
        tension: 40,
        useNativeDriver: true,
      }),
    ]).start();

    let cancelled = false;
    const prepare = async () => {
      const startedAt = performance.now();
      const timing: Record<string, number> = {};
      if (Platform.OS === 'android') {
        const diagnostics = requireOptionalNativeModule<{ getProcessElapsedMs?: () => number }>('BundledContent');
        const elapsed = diagnostics?.getProcessElapsedMs?.();
        if (elapsed !== undefined) timing.nativeToStartupScreenMs = elapsed;
      }
      async function measure<T>(label: string, run: () => Promise<T>): Promise<T> {
        const start = performance.now();
        try { return await run(); }
        finally { timing[label] = performance.now() - start; }
      }
      // Paint the startup screen before any local preparation begins.
      await yieldToStartupUi();
      if (cancelled) return;
      const prepareNativeContent = async () => {
        if (Platform.OS === 'web') return;
        setProgress((current) => ({ ...current, step: 1, message: '正在检查本地任务内容…' }));
        const offline = await measure('questMs', () => getQuestOfflineStatus((state) => {
          if (!cancelled) setProgress((current) => questStartupProgress(current, state));
        }));
        if (!offline.complete) throw new Error('本地任务内容校验未通过，请重试');
        if (cancelled) return;
        // Word audio is required before entry, but has no separate startup stage.
        await measure('wordAudioMs', initializeBundledWordAudio);
        if (cancelled) return;
        setProgress((current) => ({ step: 2, operation: current.operation, message: '正在完成启动检查…' }));
        await yieldToStartupUi();
        await Promise.all([
          measure('questAudioIndexMs', initializeQuestAudioAvailability),
          measure('playbackModeMs', initializePlaybackAudioMode),
        ]);
      };
      const authentication = measure('authenticationMs', restoreAuthentication);
      // Only the signed-in account's cached language and relevant tips belong
      // on startup. Do not delay content preparation for a preference request.
      void authentication.then(async authenticated => {
        if (!authenticated || cancelled) return;
        const user = await getStoredUser();
        if (!user || cancelled) return;
        const [cached, id] = await Promise.all([readStudyPreferencesCache(user.id), AsyncStorage.getItem(STARTUP_HELP_KEY)]);
        if (!cached || cancelled) return;
        setEn(cached.value.locale === 'en');
        setHelp(nextStartupHelp(id, cached.value.wordStudyEnabled === true));
      }).catch(error => console.warn('[startup-help] Could not load preferences', error));
      const [authenticated] = await Promise.all([authentication, prepareNativeContent()]);
      if (cancelled) return;
      setProgress((current) => ({ step: 2, operation: current.operation, message: '准备完成，正在进入应用…' }));
      await yieldToStartupUi();
      console.info(`[startup] ${JSON.stringify({ ...timing, elapsedMs: performance.now() - startedAt })}`);
      if (!cancelled) router.replace(authenticated ? '/main' : '/login');
    };
    void prepare().catch((error: unknown) => {
      if (cancelled) return;
      recordAppLog('error', ['[startup] preparation failed', error]);
      setStartupError(true);
    });
    return () => {
      cancelled = true;
    };
  }, [router, fadeAnim, scaleAnim, attempt]);

  return (
    <View style={styles.container}>
      <View pointerEvents="none" style={styles.bgDecoration} />
      <ScrollView contentContainerStyle={[styles.scrollContent, {
        paddingTop: insets.top + spacing.xl,
        paddingBottom: insets.bottom + spacing.xl,
      }]}>
        <Animated.View
          style={[
            styles.content,
            {
              opacity: fadeAnim,
              transform: [{ scale: scaleAnim }],
            },
          ]}
        >
          {/* Brand Name */}
          <Text style={styles.brandName}>{en ? siteConfig.productNameEn : siteConfig.productNameZh}</Text>
          <Text style={styles.tagline}>{en ? 'Every word has a story' : '让每个单词都有来处'}</Text>

          <View style={styles.progressCard}>
            <View style={styles.progressHeading}>
              <Text style={styles.progressLabel}>{en ? (startupError ? 'Startup incomplete' : progress.operation === 'first-install' ? 'Preparing local content' : progress.operation === 'data-update' ? 'Updating local content' : 'Startup') : startupError ? '启动未完成' : progress.operation === 'first-install' ? '首次准备本地内容' : progress.operation === 'data-update' ? '正在更新本地内容' : '启动检查'}</Text>
              <Text style={styles.progressMeta}>{en ? 'Step' : '步骤'} {progress.step + 1} / {steps.length}</Text>
            </View>
            <Text accessibilityLiveRegion="polite" style={styles.progressMessage}>{en ? englishStartupMessage(progress) : startupError ? `未完成：${progress.message.replace(/^正在/, '').replace(/…$/, '')}` : progress.message}</Text>
            {startupError ? <Text accessibilityLiveRegion="assertive" style={styles.errorText}>
              {en ? 'Please retry. If this continues, check the available space on your device.' : '请重试。如果仍无法启动，请检查设备的可用空间。'}
            </Text> : <>
              {progress.detail ? <Text style={styles.progressDetail}>{en ? progress.detail.replace('已处理', 'Processed') : progress.detail}</Text> : null}
              {progress.fraction !== undefined ? <>
                <View accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: Math.floor(progress.fraction * 100) }} style={styles.progressTrack}>
                  <View style={[styles.progressFill, { width: `${progress.fraction * 100}%` }]} />
                </View>
                <View style={styles.progressHeading}><Text style={styles.progressDetail}>{en ? 'Progress' : '处理进度'} {Math.floor(progress.fraction * 100)}%</Text><Text style={styles.progressDetail}>{en ? `${elapsedSeconds}s elapsed` : `已等待 ${elapsedSeconds} 秒`}</Text></View>
              </> : <View style={styles.workingRow}><ActivityIndicator size="small" color={colors.primary} /><Text style={styles.progressDetail}>{en ? `Working… ${elapsedSeconds}s` : elapsedSeconds >= 2 ? `正在处理 · 已等待 ${elapsedSeconds} 秒` : '正在处理…'}</Text></View>}
            </>}
            <View style={styles.stepsRow}>{steps.map((label, index) => <View key={label} style={styles.step}>
              <View style={[styles.stepLine, index <= progress.step && styles.stepLineActive]} />
              <Text style={[styles.stepLabel, index === progress.step && styles.stepLabelActive]}>{index < progress.step ? `✓ ${label}` : label}</Text>
            </View>)}</View>
            {startupError ? <TouchableOpacity accessibilityRole="button" onPress={() => { setStartupError(false); setElapsedSeconds(0); setProgress(INITIAL_STARTUP_PROGRESS); setAttempt((value) => value + 1); }} style={styles.retryButton}>
              <Text style={styles.retryText}>{en ? 'Retry' : '重试'}</Text>
            </TouchableOpacity> : <Text style={styles.preparationHint}>{en ? (progress.operation === 'startup' ? 'The app will open when the checks finish.' : 'Keep the app open while we prepare quests for offline reading.') : progress.operation === 'startup' ? '正在检查本地内容，完成后自动进入应用。' : '首次安装或内容更新需要准备本地数据，请保持应用打开。完成后可离线查看任务文本。'}</Text>}
          </View>
        </Animated.View>

        {help ? <View style={styles.helpCard} onLayout={() => {
          if (recordedHelp.current) return;
          recordedHelp.current = true;
          void AsyncStorage.setItem(STARTUP_HELP_KEY, help.id)
            .catch(error => console.warn('[startup-help] could not record the displayed item', error));
        }}>
          <Text style={styles.helpLabel}>{en ? 'Tips' : '使用帮助'}</Text>
          <Text style={styles.helpTitle}>{help[en ? 'en' : 'zh'].title}</Text>
          <Text style={styles.helpText}>{help[en ? 'en' : 'zh'].text}</Text>
        </View> : null}
      </ScrollView>
    </View>
  );
}

const createStyles = (colors: ThemePalette) => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  scrollContent: {
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: spacing.xl,
  },
  content: {
    alignItems: 'center',
    width: '100%',
    maxWidth: 420,
  },
  brandName: {
    fontSize: typography.sizes['3xl'],
    fontWeight: typography.weights.bold,
    color: colors.foreground,
    marginBottom: spacing.xs,
  },
  tagline: {
    fontSize: typography.sizes.base,
    color: colors.mutedForeground,
    marginBottom: spacing.xl,
  },
  progressCard: { width: '100%', marginTop: spacing.md, padding: spacing.lg, gap: spacing.md, backgroundColor: colors.surface, borderRadius: borderRadius.xl, borderWidth: 1, borderColor: colors.border },
  progressHeading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  progressLabel: { flexShrink: 1, color: colors.primaryDark, fontSize: typography.sizes.xs, fontWeight: typography.weights.semibold },
  progressMeta: { color: colors.mutedForeground, fontSize: typography.sizes.xs },
  progressMessage: { color: colors.foreground, fontSize: typography.sizes.base, fontWeight: typography.weights.semibold, lineHeight: 25 },
  progressDetail: { color: colors.mutedForeground, fontSize: typography.sizes.xs },
  progressTrack: { height: 6, borderRadius: borderRadius.full, backgroundColor: colors.muted, overflow: 'hidden' },
  progressFill: { height: '100%', backgroundColor: colors.primary, borderRadius: borderRadius.full },
  workingRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  stepsRow: { flexDirection: 'row', gap: spacing.sm },
  step: { flex: 1, minWidth: 0, gap: spacing.xs },
  stepLine: { height: 3, borderRadius: borderRadius.full, backgroundColor: colors.muted },
  stepLineActive: { backgroundColor: colors.primary },
  stepLabel: { color: colors.mutedForeground, fontSize: 10, textAlign: 'center' },
  stepLabelActive: { color: colors.primaryDark, fontWeight: typography.weights.semibold },
  preparationHint: { color: colors.mutedForeground, fontSize: typography.sizes.xs, lineHeight: 19 },
  errorText: { color: colors.error, fontSize: typography.sizes.sm, lineHeight: 23 },
  retryButton: { alignSelf: 'flex-start', paddingHorizontal: spacing.lg, paddingVertical: spacing.sm, backgroundColor: colors.primary, borderRadius: borderRadius.full },
  retryText: { color: colors.primaryForeground, fontSize: typography.sizes.sm, fontWeight: typography.weights.semibold },
  helpCard: {
    width: '100%',
    maxWidth: 420,
    marginTop: spacing.xl,
    padding: spacing.xl,
    backgroundColor: colors.surface,
    borderRadius: borderRadius.lg,
    borderWidth: 1,
    borderColor: colors.border,
  },
  helpLabel: {
    fontSize: typography.sizes.xs,
    fontWeight: typography.weights.semibold,
    color: colors.primary,
    marginBottom: spacing.md,
  },
  helpTitle: {
    fontSize: typography.sizes.base,
    fontWeight: typography.weights.semibold,
    color: colors.foreground,
    lineHeight: 24,
    marginBottom: spacing.sm,
  },
  helpText: {
    fontSize: typography.sizes.sm,
    lineHeight: 24,
    color: colors.mutedForeground,
  },
  bgDecoration: {
    position: 'absolute',
    width: 300,
    height: 300,
    borderRadius: 150,
    backgroundColor: colors.primary,
    opacity: 0.03,
    top: -100,
    right: -100,
  },
});
