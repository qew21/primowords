import { useCallback, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { useThemeStyles } from '../components/AppThemeProvider';
import { ReadingPractice as Practice } from '../reading/ReadingPractice';
import { spacing, type ThemePalette } from '../theme';
import { LegacyDatabaseBusyError } from './story-database';
import { listPracticeQuestionsWithHistory } from './browser-story-history.web';
import type { ReadingPracticeProps } from './story-agent-types';

export const ReadingPractice = { Entry: Practice.Entry, Session };

function Session(props: ReadingPracticeProps) {
  const { account, quest, discussionEnabled: aiEnabled, onStart, english } = props;
  const router = useRouter();
  const styles = useThemeStyles(createStyles);
  const [started, setStarted] = useState<Set<string>>();
  const [historyError, setHistoryError] = useState<'busy' | 'failed' | null>(null);
  const [historyRetry, setHistoryRetry] = useState(0);
  useFocusEffect(useCallback(() => {
    if (!aiEnabled || !account) {
      setStarted(undefined);
      setHistoryError(null);
      return;
    }
    let active = true;
    void listPracticeQuestionsWithHistory(account, quest.id).then(ids => {
      if (!active) return;
      setHistoryError(null);
      setStarted(ids);
    }).catch(error => {
      if (!active) return;
      console.warn('[reading-practice] Failed to load history', error);
      setStarted(undefined);
      setHistoryError(error instanceof LegacyDatabaseBusyError ? 'busy' : 'failed');
    });
    return () => { active = false; };
  }, [account, aiEnabled, quest.id, historyRetry]));

  return <Practice.Session {...props} discussion={aiEnabled ? {
    started,
    hint: english ? 'Choose a question to practice with AI. You can mix English and Chinese.' : '选一题和 AI 练习英语，回答时可以中英混用。',
    open(item) {
      onStart();
      router.push({ pathname: '/story-companion', params: { practiceQuest: String(quest.id), practiceQuestion: item.id } });
    },
    notice: historyError ? <View style={styles.line}>
        <Text accessibilityRole="alert" style={styles.error}>
          {historyError === 'busy'
            ? (english ? 'Refresh or close older preview tabs, then retry.' : '请刷新或关闭旧版预览页后重试。')
            : (english ? 'Cannot read practice history.' : '暂时无法读取练习记录。')}
        </Text>
        <Pressable accessibilityRole="button" onPress={() => setHistoryRetry(value => value + 1)} style={styles.link}>
          <Text style={styles.action}>{english ? 'Retry' : '重试'}</Text>
        </Pressable>
      </View> : null,
  } : undefined} />;
}

const createStyles = (colors: ThemePalette) => StyleSheet.create({
  line: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  action: { color: colors.primaryDark, fontSize: 14, fontWeight: '600' },
  link: { minHeight: 36, alignSelf: 'flex-start', alignItems: 'center', flexDirection: 'row', gap: spacing.xs },
  error: { color: colors.error, fontSize: 14, lineHeight: 21 },
});
