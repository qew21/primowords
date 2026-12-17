import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useAppTheme, useThemeStyles } from '../components/AppThemeProvider';
import { QuestStep } from '../components/QuestStep';
import { getQuestReaderTextMetrics } from '../lib/quest-reader';
import { formatQuestDisplayText } from '../lib/quest-text-format';
import { spacing, type ThemePalette } from '../theme';
import type { QuestDetail } from '../types/genshin';
import type { ReaderLanguageMode } from '../lib/reader-language';
import { hasReadingQuestions, readReadingQuestions, type ReadingQuestion } from './reading-bank';
import { revision } from './question-record';

export type PracticeProps = {
  children: ReactNode;
  heading: ReactNode;
  language: ReaderLanguageMode;
  fontSize: number;
  quest: QuestDetail;
  english: boolean;
  discussion?: {
    open: (question: ReadingQuestion) => void;
    started?: Set<string>;
    hint: string;
    notice: ReactNode;
  };
};

// Width, language and font changes remount the reader list. Keep the loaded
// questions and revealed answers in the quest, outside that list.
const EntryContext = createContext<ReactNode>(null);

export const ReadingPractice = {
  Session(props: PracticeProps) {
    // Standalone exports without a reading bank do not offer practice.
    if (revision === undefined) return props.children;
    if ([40064, 40065, 40066, 40067, 40068, 40069, 40070, 40071, 40072, 40073, 40074, 40075, 40076, 40077, 79035].includes(props.quest.id)) return <EntryContext.Provider value={<Text style={{padding:16,color:'#778899'}}>{props.english ? 'Reading questions are unavailable for this quest.' : '本任务暂无阅读题。'}</Text>}>{props.children}</EntryContext.Provider>;
    return hasReadingQuestions(props.quest) ? <PracticeSession key={props.quest.id} {...props} /> : props.children;
  },
  Entry() {
    return useContext(EntryContext);
  },
};

function PracticeSession({ children, heading, quest, english, language, fontSize, discussion }: PracticeProps) {
  const styles = useThemeStyles(createStyles);
  const { colors } = useAppTheme();
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<{ quest: QuestDetail; retry: number; items: ReadingQuestion[] | null }>();
  const questions = result?.quest === quest && result.retry === retry ? result.items : undefined;
  const loadError = questions === null;
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});
  const [quotes, setQuotes] = useState<Record<string, boolean>>({});
  const { primaryLineHeight, translationFontSize, translationLineHeight } = getQuestReaderTextMetrics(fontSize);
  const bilingual = language === 'both';
  const chinese = language === 'zh';

  useEffect(() => {
    let active = true;
    void readReadingQuestions(quest).then(items => {
      if (active) setResult({ quest, retry, items });
    }).catch(error => {
      if (!active) return;
      console.warn('[reading-practice] Failed to load questions', error);
      setResult({ quest, retry, items: null });
    });
    return () => { active = false; };
  }, [quest, retry]);

  function open(item: ReadingQuestion) {
    if (discussion) return discussion.open(item);
    setRevealed(current => ({ ...current, [item.id]: !current[item.id] }));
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
      <Text style={styles.hint}>{discussion?.hint ?? (english ? 'Try answering in English, then tap a question to check your answer.' : '先试着用英语回答，再点题目对照参考答案。')}</Text>
      {discussion?.notice}
      {questions.map((item, index) => {
        const action = discussion?.started?.has(item.id) ? (english ? 'Continue' : '继续') : (english ? 'Answer' : '作答');
        const expanded = !discussion && !!revealed[item.id];
        const showLines = quotes[item.id];
        const label = english ? 'Question ' + (index + 1) : '第 ' + (index + 1) + ' 题';
        return <QuestStep key={item.id} index={index}>
          <Pressable accessibilityRole="button" onPress={() => open(item)}
            accessibilityLabel={label + ' · ' + (chinese ? item.question.zh : item.question.en) + (discussion ? ' · ' + action : '')}
            accessibilityState={discussion ? undefined : { expanded }} style={styles.line}>
            <View style={styles.copy}>{textPair(item.question)}</View>
            {discussion ? <View style={styles.link}>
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
