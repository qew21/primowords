import { useMemo, useRef, useState } from 'react';
import { Keyboard, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useThemeStyles } from './AppThemeProvider';
import { borderRadius, spacing, typography, type ThemePalette } from '../theme';
import { createQuestOpenRequestId } from '../lib/navigation';
import type { AppLocale } from '../../shared/preferences';
import { studyDateKey } from '../../shared/study-day';
import { normalizeClozeAnswer, selectClozeRound, shufflePracticeOptions, type DialogueClozeQuestion, type DialogueClozeResult } from '../lib/dialogue-cloze';
import { DialogueClozeAudioButton } from './DialogueClozeAudioButton';

export function DialogueClozePractice({ questions, dateKey, choiceMode = false, onReturn, onExpired, locale = 'zh' }: {
  locale?: AppLocale;
  questions: DialogueClozeQuestion[];
  dateKey: string;
  choiceMode?: boolean;
  onReturn: () => void;
  onExpired: () => void;
}) {
  const zh = locale === 'zh';
  const styles = useThemeStyles(createStyles);
  const router = useRouter();
  const scroll = useRef<ScrollView>(null);
  const answerLock = useRef(false);
  const stopAudioRef = useRef<() => void>(() => {});
  const helpedRef = useRef(false);
  const [round, setRound] = useState(() => selectClozeRound(questions));
  const [choicePool] = useState(() => [...new Set(questions.map(question => question.answer))]);
  const [index, setIndex] = useState(0);
  const [input, setInput] = useState('');
  const [firstLetterShown, setFirstLetterShown] = useState(false);
  const [audioMessage, setAudioMessage] = useState<string | null>(null);
  const [results, setResults] = useState<DialogueClozeResult[]>([]);
  const [complete, setComplete] = useState(false);
  const current = round[index];
  const result = results[index];
  const choices = useMemo(() => {
    if (!choiceMode || !current) return [];
    return shufflePracticeOptions([current.answer, ...shufflePracticeOptions(choicePool.filter(
      option => option !== current.answer,
    )).slice(0, 3)]);
  }, [choiceMode, choicePool, current]);
  const needsPractice = results.filter(item => !item.matched || item.helped);

  const checkDate = () => {
    if (studyDateKey(new Date()) === dateKey) return true;
    Keyboard.dismiss();
    onExpired();
    return false;
  };
  const answer = (revealed = false, response = input) => {
    if (!checkDate() || !current || result || answerLock.current || (!revealed && !response.trim())) return;
    answerLock.current = true;
    stopAudioRef.current();
    Keyboard.dismiss();
    // Post-study practice feedback lives only in this round.
    setResults(previous => [...previous, {
      question: current,
      input: response.trim(),
      matched: !revealed && normalizeClozeAnswer(response) === current.answer,
      helped: helpedRef.current,
      revealed,
    }]);
  };
  const beforePlay = async () => {
    if (!checkDate()) throw new Error(zh ? '练习已过期，请重新开始' : 'This round has expired. Start a new round.');
    if (!answerLock.current) helpedRef.current = true;
  };
  const showFirstLetter = () => {
    if (!checkDate() || answerLock.current || firstLetterShown) return;
    helpedRef.current = true;
    setFirstLetterShown(true);
  };
  const resetQuestion = () => {
    stopAudioRef.current();
    answerLock.current = false;
    helpedRef.current = false;
    setInput(''); setFirstLetterShown(false);
    setAudioMessage(null);
    scroll.current?.scrollTo({ y: 0, animated: false });
  };
  const next = () => {
    if (!checkDate()) return;
    stopAudioRef.current();
    if (index === round.length - 1) { setComplete(true); scroll.current?.scrollTo({ y: 0, animated: false }); }
    else { setIndex(index + 1); resetQuestion(); }
  };
  const retry = () => {
    if (!checkDate()) return;
    setRound(selectClozeRound(needsPractice.map(item => item.question)));
    setIndex(0); setResults([]); setComplete(false); resetQuestion();
  };
  const openSource = () => {
    if (!checkDate() || !result) return;
    const { example } = result.question;
    const target = example.questTarget;
    const voice = example.audioTarget?.type === 'character' ? example.audioTarget : null;
    // Push above the review Stack. Existing returnToHistory handling pops to
    // the actual origin screen, preserving this exercise's state and input.
    if (target && example.canOpenQuest) router.push({ pathname: '/quests', params: {
      questId: String(target.questId), questVersion: target.version, section: target.section,
      itemId: target.itemId, targetText: example.exampleEn, word: current.word,
      openRequestId: createQuestOpenRequestId(), returnToHistory: '1',
    } });
    else if (voice) router.push({ pathname: '/quests', params: {
      characterId: voice.characterId, voiceLineId: voice.lineId, word: current.word, returnToHistory: '1',
    } });
  };

  const returnLabel = zh ? '返回今日词单' : 'Back to today’s list';
  if (!current || (choiceMode && choicePool.length < 2)) return <View style={styles.empty}>
    <Text style={styles.notice}>{choiceMode
      ? (zh ? '语境选词至少需要两个不同答案的原神例句。' : 'Words in context needs at least two Genshin examples with different answers.')
      : (zh ? '当天已作答的单词中，没有可用于填空的原神例句。' : 'None of today’s words have Genshin examples for this exercise.')}</Text>
    <TouchableOpacity onPress={onReturn} style={styles.primary}><Text style={styles.primaryText}>{returnLabel}</Text></TouchableOpacity>
  </View>;
  const matchLabel = zh ? '与原句一致' : 'Matches the original';
  const isVoice = current.example.audioTarget?.type === 'character';

  return <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
    <ScrollView ref={scroll} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
      {complete ? <>
        <Text style={styles.heading}>{zh ? '这一轮练习完成' : 'Round complete'}</Text>
        <View style={styles.stats}>
          {[[zh ? '独立答对' : 'Without hints', results.filter(item => item.matched && !item.helped).length], [zh ? '待巩固' : 'To practice', needsPractice.length]].map(([label, count]) => <View key={label}><Text style={styles.count}>{count}</Text><Text style={styles.muted}>{label}</Text></View>)}
        </View>
        {results.map(item => <View key={item.question.word} style={styles.resultRow}><Text style={styles.resultWord}>{item.question.word}</Text><Text style={styles.muted}>{item.revealed
          ? (zh ? '查看了原句' : 'Revealed')
          : !item.matched ? (zh ? '与原句不同' : 'Different wording')
            : item.helped ? (zh ? '借助提示答对' : 'Correct with help') : matchLabel}</Text></View>)}
        {needsPractice.length ? <TouchableOpacity accessibilityRole="button" onPress={retry} style={styles.primary}><Text style={styles.primaryText}>{zh ? `重练需巩固的词（${needsPractice.length}）` : `Practice again (${needsPractice.length})`}</Text></TouchableOpacity> : null}
        <TouchableOpacity accessibilityRole="button" onPress={onReturn} style={styles.secondary}><Text style={styles.secondaryText}>{returnLabel}</Text></TouchableOpacity>
      </> : <>
        <Text style={styles.muted}>{zh ? '本轮练习不会改变熟练度或复习计划。' : 'This round keeps your mastery and review schedule unchanged.'}</Text>
        <Text style={styles.muted}>{zh ? `第 ${index + 1} / ${round.length} 题` : `Question ${index + 1} of ${round.length}`}</Text>
        <View style={styles.progressTrack}><View style={[styles.progressFill, { width: `${((index + (result ? 1 : 0)) / round.length) * 100}%` }]} /></View>
        <View style={styles.metadata}><Text style={styles.source}>{isVoice ? (zh ? '原神角色语音' : 'Genshin voice line') : (zh ? '原神任务对白' : 'Genshin quest dialogue')} · {current.example.questTarget?.version ? `v${current.example.questTarget.version}` : current.example.contextTitle}</Text></View>
        <View style={styles.sentenceRow}>
          <Text style={styles.sentence} selectable={Boolean(result)}>{current.parts.map((part, partIndex) => <Text key={partIndex} style={part.blank ? styles.blank : undefined}>{part.blank ? result ? part.text : ' ______ ' : part.text}</Text>)}</Text>
          <DialogueClozeAudioButton locale={locale} key={current.word} word={current.word} example={current.example} beforePlay={beforePlay} stopRef={stopAudioRef} onStatusChange={setAudioMessage} />
        </View>
        {audioMessage ? <Text accessibilityRole="alert" style={styles.audioMessage}>{audioMessage}{zh && audioMessage.includes('失败') ? '，点击播放重试。' : ''}</Text> : null}
        <Text style={styles.translation}>{current.example.exampleZh}</Text>
        {!result && choiceMode ? <>
          <Text style={styles.inputLabel}>{zh ? '选出原句中缺少的单词' : 'Choose the missing word'}</Text>
          {choices.map(option => <TouchableOpacity key={option} accessibilityRole="button" onPress={() => answer(false, option)} style={styles.secondary}><Text style={styles.secondaryText}>{option}</Text></TouchableOpacity>)}
        </> : null}
        {!result && !choiceMode ? <>
          <Text style={styles.inputLabel}>{zh ? '填入原句中的单词（使用句中形式）' : 'Type the missing word as it appears in the original line.'}</Text>
          <TextInput accessibilityLabel={zh ? '填入原句中的单词' : 'Fill in the missing word'} style={styles.input} value={input} onChangeText={setInput} placeholder={zh ? '输入英文单词' : 'Enter an English word'} placeholderTextColor={styles.muted.color} autoCapitalize="none" autoCorrect={false} spellCheck={false} autoComplete="off" importantForAutofill="no" returnKeyType="done" onSubmitEditing={() => answer()} />
          <View style={styles.helperRow}>
            <TouchableOpacity accessibilityRole="button" accessibilityState={{ disabled: firstLetterShown }} disabled={firstLetterShown} onPress={showFirstLetter} style={styles.helperButton}><Text style={styles.link}>{firstLetterShown ? (zh ? `首字母：${current.answer.charAt(0)}` : `Starts with ${current.answer.charAt(0)}`) : (zh ? '提示首字母' : 'First letter')}</Text></TouchableOpacity>
            <TouchableOpacity accessibilityRole="button" onPress={() => answer(true)} style={styles.helperButton}><Text style={styles.link}>{zh ? '查看原句' : 'Show original'}</Text></TouchableOpacity>
          </View>
        </> : null}
        {result ? <>
          <View style={styles.feedback} accessibilityLiveRegion="polite">
            <Text style={styles.feedbackTitle}>{result.matched ? matchLabel : (zh ? `原句用的是 ${current.answer}` : `The original uses “${current.answer}”`)}</Text>
            <Text style={styles.definition}>{current.word}{current.definition ? ` · ${current.definition}` : ''}</Text>
            {!result.matched && !result.revealed ? <><Text style={styles.muted}>{zh ? `你的填写：${result.input}` : `You entered “${result.input}”`}</Text><Text style={styles.muted}>{zh ? '与原句不同，不代表其他表达一定错误。' : 'Other wording may also make sense here.'}</Text></> : null}

          </View>
          {(current.example.questTarget && current.example.canOpenQuest) || current.example.audioTarget?.type === 'character' ? <TouchableOpacity accessibilityRole="link" onPress={openSource} style={styles.sourceLink}><Text style={styles.link}>{zh ? '查看原文与配音' : 'Open dialogue and audio'} ›</Text><Text style={styles.muted}>{current.example.contextTitle}</Text></TouchableOpacity> : null}
          <TouchableOpacity accessibilityRole="button" onPress={next} style={styles.primary}><Text style={styles.primaryText}>{index === round.length - 1 ? (zh ? '查看本轮结果' : 'See results') : (zh ? '下一题' : 'Next')}</Text></TouchableOpacity>
        </> : !choiceMode ? <>
          <TouchableOpacity accessibilityRole="button" accessibilityState={{ disabled: !input.trim() }} disabled={!input.trim()} onPress={() => answer()} style={[styles.primary, (!input.trim()) && styles.disabled]}><Text style={styles.primaryText}>{zh ? '提交答案' : 'Check answer'}</Text></TouchableOpacity>
        </> : null}
      </>}
    </ScrollView>
  </KeyboardAvoidingView>;
}

const createStyles = (colors: ThemePalette) => StyleSheet.create({
  flex: { flex: 1 }, content: { padding: spacing.lg, paddingBottom: spacing['2xl'], flexGrow: 1 },
  muted: { color: colors.mutedForeground, fontSize: typography.sizes.sm, lineHeight: 21 },
  heading: { color: colors.foreground, fontSize: typography.sizes.xl, fontWeight: typography.weights.bold, marginBottom: spacing.md },
  progressTrack: { height: 4, backgroundColor: colors.muted, borderRadius: 2, marginTop: spacing.sm, marginBottom: spacing.xl },
  progressFill: { height: 4, backgroundColor: colors.primary, borderRadius: 2 },
  metadata: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm, marginBottom: spacing.md },
  source: { color: colors.mutedForeground, fontSize: typography.sizes.xs, flexShrink: 1 },
  sentenceRow: { flexDirection: 'row', alignItems: 'flex-start', marginBottom: spacing.lg },
  sentence: { flex: 1, color: colors.foreground, fontSize: 18, lineHeight: 30 },
  audioMessage: { color: colors.mutedForeground, fontSize: typography.sizes.xs, lineHeight: 19, marginTop: -spacing.md, marginBottom: spacing.md },
  blank: { color: colors.primaryDark, fontWeight: typography.weights.semibold },
  translation: { color: colors.mutedForeground, fontSize: typography.sizes.base, lineHeight: 25, paddingTop: spacing.md, borderTopColor: colors.border, borderTopWidth: 1, marginBottom: spacing.md },
  inputLabel: { color: colors.mutedForeground, fontSize: typography.sizes.sm, marginBottom: spacing.sm, marginTop: spacing.md },
  input: { color: colors.foreground, backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1, borderRadius: borderRadius.md, paddingHorizontal: spacing.md, paddingVertical: 12, fontSize: 18, minHeight: 50 },
  helperRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', marginTop: spacing.xs },
  helperButton: { minHeight: 44, minWidth: 120, justifyContent: 'center' }, link: { color: colors.primaryDark, fontSize: typography.sizes.sm },
  primary: { backgroundColor: colors.primary, borderRadius: borderRadius.md, minHeight: 48, alignItems: 'center', justifyContent: 'center', padding: spacing.md, marginTop: spacing.lg },
  primaryText: { color: colors.primaryForeground, fontSize: typography.sizes.base, fontWeight: typography.weights.semibold }, disabled: { opacity: 0.45 },
  secondary: { borderColor: colors.border, borderWidth: 1, borderRadius: borderRadius.md, minHeight: 48, alignItems: 'center', justifyContent: 'center', padding: spacing.md, marginTop: spacing.md },
  secondaryText: { color: colors.foreground, fontSize: typography.sizes.base },
  feedback: { backgroundColor: colors.primarySoft, borderRadius: borderRadius.md, padding: spacing.md, gap: spacing.sm },
  feedbackTitle: { color: colors.primaryDark, fontSize: typography.sizes.base, fontWeight: typography.weights.semibold },
  definition: { color: colors.foreground, fontSize: typography.sizes.base, lineHeight: 24 },
  sourceLink: { paddingVertical: spacing.md, gap: spacing.xs, minHeight: 44 },
  notice: { color: colors.mutedForeground, fontSize: typography.sizes.xs, lineHeight: 20, textAlign: 'center', marginTop: spacing.xl },
  stats: { flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm, paddingVertical: spacing.lg, borderBottomColor: colors.border, borderBottomWidth: 1 },
  count: { color: colors.foreground, fontSize: 28, fontWeight: typography.weights.semibold },
  resultRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm, paddingVertical: spacing.md, borderBottomColor: colors.border, borderBottomWidth: 1 },
  resultWord: { color: colors.foreground, fontSize: typography.sizes.base, flexShrink: 1 },
  empty: { padding: spacing.lg },
});
