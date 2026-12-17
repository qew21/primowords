import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useFocusEffect, useRouter } from 'expo-router';
import { useAppTheme, useThemeStyles } from '../components/AppThemeProvider';
import { QuestStep } from '../components/QuestStep';
import { getQuestReaderTextMetrics } from '../lib/quest-reader';
import { formatQuestDisplayText } from '../lib/quest-text-format';
import { spacing, type ThemePalette } from '../theme';
import { LegacyDatabaseBusyError } from './story-database';
import { listPracticeQuestionsWithHistory } from './browser-story-history.web';
import { hasReadingQuestions, readReadingQuestions, type ReadingQuestion } from './reading-question-bank';
import type { ReadingPracticeProps } from './story-agent-types';

// Width, language and font changes remount the reader list. Keep the loaded
// questions and revealed answers in the quest, outside that list.
const EntryContext = createContext<ReactNode>(null);

export const ReadingPractice = {
  Session(props: ReadingPracticeProps) {
    if ([40064, 40065, 40066, 40067, 40068, 40069, 40070, 40071, 40072, 40073, 40074, 40075, 40076, 40077, 79035].includes(props.quest.id)) return <EntryContext.Provider value={<Text style={{padding:16,color:'#778899'}}>{props.english ? 'Reading questions are unavailable for this quest.' : '本任务暂无阅读题。'}</Text>}>{props.children}</EntryContext.Provider>;
    return hasReadingQuestions(props.quest) ? <PracticeSession {...props} /> : props.children;
  },
  Entry() {
    return useContext(EntryContext);
  },
};

function PracticeSession({ children, heading, account, quest, english, language, fontSize, aiEnabled, onStart }: ReadingPracticeProps) {
  const router = useRouter();
  const styles = useThemeStyles(createStyles);
  const { colors } = useAppTheme();
  const [questions, setQuestions] = useState<ReadingQuestion[]>();
  const [started, setStarted] = useState<Set<string>>();
  const [historyError, setHistoryError] = useState<'busy' | 'failed' | null>(null);
  const [historyRetry, setHistoryRetry] = useState(0);
  const [loadError, setLoadError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});
  const [quotes, setQuotes] = useState<Record<string, boolean>>({});
  const { primaryLineHeight, translationFontSize, translationLineHeight } = getQuestReaderTextMetrics(fontSize);
  const bilingual = language === 'both';
  const chinese = language === 'zh';

  useEffect(() => {
    let active = true;
    setLoadError(false);
    void readReadingQuestions(quest).then(items => {
      if (active) setQuestions(items);
    }).catch(error => {
      if (!active) return;
      console.warn('[reading-practice] Failed to load questions', error);
      setLoadError(true);
    });
    return () => { active = false; };
  }, [quest, retry]);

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

  function open(item: ReadingQuestion) {
    if (!aiEnabled) {
      setRevealed(current => ({ ...current, [item.id]: !current[item.id] }));
      return;
    }
    onStart();
    router.push({ pathname: '/story-companion', params: { practiceQuest: String(quest.id), practiceQuestion: item.id } });
  }

  function textPair(pair: ReadingQuestion['question'], answer = false) {
    return <View style={styles.pair}>
      <Text selectable={answer} style={[styles.text, { fontSize, lineHeight: primaryLineHeight }]}>
        {chinese && !answer ? pair.zh : pair.en}
      </Text>
      {bilingual || (chinese && answer) ? <Text selectable={answer}
        style={[styles.translation, { fontSize: translationFontSize, lineHeight: translationLineHeight }]}>{pair.zh}</Text> : null}
    </View>;
  }

  const entry = <View style={styles.section}>
    {heading}
    {loadError ? <View style={styles.line}>
      <Text accessibilityRole="alert" style={styles.error}>{english ? 'Could not load these questions.' : '未能读取这个任务的练习。'}</Text>
      <Pressable accessibilityRole="button" onPress={() => setRetry(value => value + 1)} style={styles.link}>
        <Text style={styles.action}>{english ? 'Retry' : '重试'}</Text>
      </Pressable>
    </View> : !questions ? <ActivityIndicator color={colors.primary} /> : <>
      <Text style={styles.hint}>{aiEnabled
        ? (english ? 'Choose a question to practice with AI. You can mix English and Chinese.' : '选一题和 AI 练习英语，回答时可以中英混用。')
        : (english ? 'Try answering in English, then tap a question to check your answer.' : '先试着用英语回答，再点题目对照参考答案。')}</Text>
      {aiEnabled && historyError ? <View style={styles.line}>
        <Text accessibilityRole="alert" style={styles.error}>
          {historyError === 'busy'
            ? (english ? 'Refresh or close older preview tabs, then retry.' : '请刷新或关闭旧版预览页后重试。')
            : (english ? 'Cannot read practice history.' : '暂时无法读取练习记录。')}
        </Text>
        <Pressable accessibilityRole="button" onPress={() => setHistoryRetry(value => value + 1)} style={styles.link}>
          <Text style={styles.action}>{english ? 'Retry' : '重试'}</Text>
        </Pressable>
      </View> : null}
      {questions.map((item, index) => {
        const action = started?.has(item.id) ? (english ? 'Continue' : '继续') : (english ? 'Answer' : '作答');
        const expanded = !aiEnabled && !!revealed[item.id];
        const showLines = quotes[item.id];
        const label = english ? 'Question ' + (index + 1) : '第 ' + (index + 1) + ' 题';
        return <QuestStep key={item.id} index={index}>
          <Pressable accessibilityRole="button" onPress={() => open(item)}
            accessibilityLabel={label + ' · ' + (chinese ? item.question.zh : item.question.en) + (aiEnabled ? ' · ' + action : '')}
            accessibilityState={aiEnabled ? undefined : { expanded }} style={styles.line}>
            <View style={styles.copy}>{textPair(item.question)}</View>
            {aiEnabled ? <View style={styles.link}>
              <Ionicons name="chatbubble-ellipses-outline" size={17} color={colors.primaryDark} />
              <Text style={styles.action}>{action}</Text>
            </View> : <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={18} color={colors.mutedForeground} />}
          </Pressable>
          {expanded ? <View style={styles.solution}>
            <Text style={styles.action}>{english ? 'Reference answer' : '参考答案'}</Text>
            {textPair(item.expectedAnswer, true)}
            <Pressable accessibilityRole="button" accessibilityState={{ expanded: showLines }}
              onPress={() => setQuotes(current => ({ ...current, [item.id]: !current[item.id] }))} style={styles.link}>
              <Text style={styles.action}>{english ? 'Source dialogue' : '原文依据'} ({item.evidenceDialogIds.length})</Text>
              <Ionicons name={showLines ? 'chevron-up' : 'chevron-down'} size={15} color={colors.primaryDark} />
            </Pressable>
            {showLines ? item.evidenceDialogIds.map(id => {
              const line = quest.dialogue.find(row => row.id === id)!;
              return <View key={id} style={styles.quote}>
                <Text selectable style={styles.text}>{line.role.en ? line.role.en + ': ' : ''}{formatQuestDisplayText(line.text.en, 'en')}</Text>
                {(bilingual || chinese) && line.text.zh ? <Text selectable style={styles.translation}>
                  {line.role.zh ? line.role.zh + '：' : ''}{formatQuestDisplayText(line.text.zh, 'zh')}
                </Text> : null}
              </View>;
            }) : null}
          </View> : null}
        </QuestStep>;
      })}
    </>}
  </View>;

  return <EntryContext.Provider value={entry}>{children}</EntryContext.Provider>;
}

const createStyles = (colors: ThemePalette) => StyleSheet.create({
  section: { gap: spacing.sm },
  hint: { color: colors.mutedForeground, fontSize: 14, lineHeight: 22, marginBottom: spacing.xs },
  line: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  copy: { flex: 1 },
  pair: { gap: spacing.xs },
  text: { color: colors.foreground, fontSize: 15, lineHeight: 24 },
  translation: { color: colors.mutedForeground, fontSize: 14, lineHeight: 22 },
  action: { color: colors.primaryDark, fontSize: 14, fontWeight: '600' },
  link: { minHeight: 36, alignSelf: 'flex-start', alignItems: 'center', flexDirection: 'row', gap: spacing.xs },
  solution: { marginTop: spacing.md, borderTopWidth: 1, borderTopColor: colors.border, paddingTop: spacing.md, gap: spacing.sm },
  quote: { borderLeftColor: colors.border, borderLeftWidth: 3, paddingLeft: spacing.md, gap: spacing.xs },
  error: { color: colors.error, fontSize: 14, lineHeight: 21 },
});
