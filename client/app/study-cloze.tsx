import { actionFailure } from '../lib/action-message';
import { useAppPreferences } from '../lib/app-preferences';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppTheme, useThemeStyles } from '../components/AppThemeProvider';
import { DialogueClozePractice } from '../components/DialogueClozePractice';
import { buildTodayDialogueCloze } from '../lib/dialogue-cloze-content';
import { todayStudiedHistory, type DialogueClozeQuestion } from '../lib/dialogue-cloze';
import { studyDateKey } from '../../shared/study-day';
import { readTodayStudyHistory } from '../lib/study-cache';
import { isLocalStudyCardEligible } from '../lib/study-word-content';
import { recordAppLog } from '../lib/app-logger';
import { readLocalQuestDetail } from '../lib/quest-content-store';
import { useSafeBack } from '../hooks/useSafeBack';
import { borderRadius, spacing, typography, type ThemePalette } from '../theme';

export default function StudyClozeScreen() {
  const { locale } = useAppPreferences();
  const zh = locale === 'zh';
  const styles = useThemeStyles(createStyles);
  const { colors } = useAppTheme();
  const insets = useSafeAreaInsets();
  const goBack = useSafeBack();
  const { deckId: rawDeckId, mode } = useLocalSearchParams<{ deckId?: string; mode?: string }>();
  const choiceMode = mode === 'choice';
  const deckId = Array.isArray(rawDeckId) ? rawDeckId[0] : rawDeckId;
  const [dateKey, setDateKey] = useState(() => studyDateKey(new Date()));
  const [attempt, setAttempt] = useState(0);
  const [questions, setQuestions] = useState<DialogueClozeQuestion[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const retry = useCallback(() => {
    setLoading(true);
    setError(null);
    setAttempt(value => value + 1);
  }, []);

  const expireDay = useCallback(() => {
    setQuestions([]);
    setDateKey(studyDateKey(new Date()));
    retry();
  }, [retry]);

  useEffect(() => {
    let active = true;
    void (async () => {
      if (!deckId) throw new Error(zh ? '未指定学习词库，请返回学习页重新打开台词填空。' : 'No deck selected. Reopen this exercise from Study.');
      const history = todayStudiedHistory(await readTodayStudyHistory(deckId), dateKey);
      const result = buildTodayDialogueCloze(history.filter(item => isLocalStudyCardEligible(item.card)), dateKey);
      if (result.invalidExampleCount) recordAppLog('warn', ['[study-cloze] skipped invalid local examples', {
        count: result.invalidExampleCount, words: result.invalidExampleWords,
        action: 'Regenerate matching bundled examples; other valid questions remain usable.',
      }]);
      const enrichedQuestions = await Promise.all(result.questions.map(async question => {
        const target = question.example.questTarget;
        if (!target) return question;
        const detail = await readLocalQuestDetail(target.questId);
        if (!detail) throw new Error(zh ? `无法读取任务“${target.questTitle}”的本地类型信息，请更新本地任务内容后重试。` : `Missing quest details for “${target.questTitle}”. Update local quest content and try again.`);
        return { ...question, example: { ...question.example, questTarget: { ...target, taskType: detail.type } } };
      }));
      if (active) setQuestions(enrichedQuestions);
    })().catch(caught => {
      if (active) {
        setQuestions([]);
        setError(actionFailure(caught, (zh ? '原神例句读取失败，请重试。' : 'Could not load Genshin examples. Try again.')));
      }
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [deckId, dateKey, attempt, zh]);

  return <View style={[styles.screen, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
    <View style={styles.header}>
      <TouchableOpacity accessibilityRole="button" accessibilityLabel={zh ? '返回' : 'Back'} onPress={goBack} style={styles.backButton}><Text style={styles.backText}>‹</Text></TouchableOpacity>
      <Text style={styles.title}>{choiceMode ? (zh ? '语境选词' : 'Words in context') : (zh ? '台词填空' : 'Fill in the blank')}</Text>
    </View>
    {loading ? <View style={styles.center}><ActivityIndicator color={colors.primary} /></View> : error ? <View style={styles.errorBox}>
      <Text accessibilityRole="alert" style={styles.errorText}>{error}</Text>
      <TouchableOpacity accessibilityRole="button" onPress={retry} style={styles.retryButton}><Text style={styles.retryText}>{zh ? '重试' : 'Retry'}</Text></TouchableOpacity>
    </View> : deckId ? <DialogueClozePractice locale={locale} key={choiceMode ? 'choice' : 'typing'} questions={questions} dateKey={dateKey} choiceMode={choiceMode} onReturn={goBack} onExpired={expireDay} /> : null}
  </View>;
}

const createStyles = (colors: ThemePalette) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.md, paddingVertical: spacing.md, borderBottomWidth: 1, borderBottomColor: colors.border, backgroundColor: colors.surface },
  backButton: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center', borderRadius: borderRadius.full, backgroundColor: colors.muted },
  backText: { marginTop: -3, color: colors.foreground, fontSize: 34, lineHeight: 38 },
  title: { flexShrink: 1, marginLeft: spacing.md, color: colors.foreground, fontSize: typography.sizes.xl, fontWeight: typography.weights.bold },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  errorBox: { alignItems: 'center', padding: spacing.xl, gap: spacing.md },
  errorText: { color: colors.error, fontSize: typography.sizes.sm, lineHeight: 22, textAlign: 'center' },
  retryButton: { minHeight: 44, justifyContent: 'center', paddingHorizontal: spacing.lg, borderRadius: borderRadius.md, backgroundColor: colors.primary },
  retryText: { color: colors.primaryForeground, fontSize: typography.sizes.base, fontWeight: typography.weights.semibold },
});
