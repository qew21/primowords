import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useRouter } from 'expo-router';
import type { SavedSentenceRef } from '../../shared/saved-sentences';
import { savedSentenceSourceKey } from '../../shared/saved-sentences';
import { GAME_SETTING_LABELS } from '../lib/game-content-search';
import { resolveSavedSentenceContent, type SavedSentenceContent } from '../lib/saved-sentence-content';
import { getAvailableQuestAudioIds } from '../lib/quest-audio-availability';
import { getBattleVoiceAudioUrl, getCharacterVoiceAudioUrl } from '../lib/api';
import { createQuestOpenRequestId } from '../lib/navigation';
import type { VoiceLanguagePreference } from '../lib/voice-preferences';
import { useThemeStyles, useAppTheme } from './AppThemeProvider';
import { SavedVoiceAudioButton } from './SavedVoiceAudioButton';
import { DEFAULT_SENTENCE_PRESENTATION, presentSentence, readerSentencePresentation } from '../lib/sentence-presentation';
import { SentencePressable } from './SentencePressable';
import { SentenceWordPanel, type SentenceContext } from './SentenceWordPanel';
import { FavoriteIcon } from './FavoriteIcon';
import { borderRadius, shadows, spacing, typography, type ThemePalette } from '../theme';

export function SavedSentenceCard({ item, locale, voiceLanguage, removing, onRemove }: {
  item: SavedSentenceRef;
  locale: 'zh' | 'en';
  voiceLanguage: VoiceLanguagePreference;
  removing: boolean;
  onRemove: () => void;
}) {
  const styles = useThemeStyles(createStyles);
  const router = useRouter();
  const { colors } = useAppTheme();
  const [resolution, setResolution] = useState<{
    key: string;
    content: SavedSentenceContent | null;
    error: string | null;
  } | null>(null);
  const [wordPanelSentence, setWordPanelSentence] = useState<SentenceContext | null>(null);
  const presentation = item.source.kind === 'gameText' ? DEFAULT_SENTENCE_PRESENTATION : readerSentencePresentation('both', voiceLanguage);
  const requestKey = `${savedSentenceSourceKey(item.source)}:${locale}:${presentation}`;
  const currentResolution = resolution?.key === requestKey ? resolution : null;
  const content = currentResolution?.content;
  const display = content && presentSentence(content, presentation);
  const loadError = currentResolution?.error ?? null;
  const [audioAvailability, setAudioAvailability] = useState<{
    key: string;
    available: boolean;
    error: string | null;
  } | null>(null);
  const [audioAvailabilityAttempt, setAudioAvailabilityAttempt] = useState(0);
  const [audioPlaybackError, setAudioPlaybackError] = useState<{ key: string; message: string } | null>(null);
  const audioDialogId = item.source.kind === 'quest' && item.source.section === 'dialogue'
    ? content?.dialogId ?? null
    : null;
  const questAudioTargetKey = item.source.kind === 'quest' && audioDialogId !== null
    ? `${savedSentenceSourceKey(item.source)}:${audioDialogId}:${voiceLanguage}`
    : null;
  const voiceAudioTargetKey = (item.source.kind === 'characterVoice' || item.source.kind === 'battleVoice')
    && content?.voiceAudioAvailable
    ? `${savedSentenceSourceKey(item.source)}:${voiceLanguage}`
    : null;
  const audioTargetKey = questAudioTargetKey ?? voiceAudioTargetKey;
  const audioCheckKey = questAudioTargetKey ? `${questAudioTargetKey}:${audioAvailabilityAttempt}` : null;
  const currentAudioAvailability = audioCheckKey && audioAvailability?.key === audioCheckKey ? audioAvailability : null;
  const currentAudioPlaybackError = audioPlaybackError?.key === audioTargetKey ? audioPlaybackError.message : null;
  const reportAudioPlaybackError = useCallback((message: string | null) => {
    if (!audioTargetKey) return;
    setAudioPlaybackError(message ? { key: audioTargetKey, message } : null);
  }, [audioTargetKey]);

  const openSource = useCallback(() => {
    if (item.source.kind === 'quest') {
      router.push({ pathname: '/quests', params: {
        questId: String(item.source.questId),
        questVersion: item.source.version,
        section: item.source.section,
        itemId: item.source.itemId,
        openRequestId: createQuestOpenRequestId(),
        returnToHistory: '1',
        returnToStudy: undefined,
        characterId: undefined,
        voiceKind: undefined,
        voiceIndex: undefined,
        voiceLineId: undefined,
        word: undefined,
        targetText: undefined,
        audioPositionSeconds: undefined,
        audioFinished: undefined,
        autoPlayExample: undefined,
      } });
      return;
    }
    if (item.source.kind === 'characterVoice' || item.source.kind === 'battleVoice') {
      router.push({ pathname: '/quests', params: {
        characterId: item.source.characterId,
        voiceKind: item.source.kind === 'battleVoice' ? 'battle' : 'character',
        voiceLineId: item.source.lineId,
        returnToHistory: '1',
        returnToStudy: undefined,
        questId: undefined,
        questVersion: undefined,
        section: undefined,
        itemId: undefined,
        openRequestId: undefined,
        word: undefined,
        targetText: undefined,
        audioPositionSeconds: undefined,
        audioFinished: undefined,
        autoPlayExample: undefined,
      } });
    }
  }, [item.source, router]);

  const openWordPanel = () => {
    if (!content) return;
    setWordPanelSentence({
      en: content.en,
      zh: content.zh,
      ja: content.ja,
      ko: content.ko,
      presentation,
      ...(audioDialogId !== null && currentAudioAvailability?.available && { playback: { dialogue: { id: audioDialogId, language: voiceLanguage } } }),
      ...(voiceAudioTargetKey && item.source.kind === 'characterVoice' && { playback: { uri: getCharacterVoiceAudioUrl(item.source.characterId, item.source.lineId, voiceLanguage) } }),
      ...(voiceAudioTargetKey && item.source.kind === 'battleVoice' && { playback: { uri: getBattleVoiceAudioUrl(item.source.characterId, item.source.lineId, voiceLanguage) } }),
      savedSource: item.source,
      quest: item.source.kind === 'quest' ? {
        questId: item.source.questId,
        version: item.source.version,
        questTitle: content.title,
        section: item.source.section,
        itemId: item.source.itemId,
      } : null,
    });
  };

  useEffect(() => {
    let active = true;
    void resolveSavedSentenceContent(item.source, locale, presentation).then((result) => {
      if (active) setResolution({ key: requestKey, content: result, error: null });
    }).catch((error: unknown) => {
      if (!active) return;
      setResolution({
        key: requestKey,
        content: null,
        error: error instanceof Error ? error.message : '本地原神内容读取失败',
      });
    });
    return () => { active = false; };
  }, [item.source, locale, presentation, requestKey]);

  useEffect(() => {
    if (item.source.kind !== 'quest' || audioDialogId === null || !audioCheckKey) return;
    const questId = item.source.questId;
    const dialogId = audioDialogId;
    const checkKey = audioCheckKey;
    let active = true;
    void getAvailableQuestAudioIds(questId, [dialogId], voiceLanguage).then((availableIds) => {
      if (active) setAudioAvailability({ key: checkKey, available: availableIds.has(dialogId), error: null });
    }).catch((caught: unknown) => {
      if (active) setAudioAvailability({
        key: checkKey,
        available: false,
        error: caught instanceof Error ? caught.message : (locale === 'zh' ? '配音信息读取失败' : 'Could not read voice availability'),
      });
    });
    return () => { active = false; };
  }, [audioCheckKey, audioDialogId, item.source, locale, voiceLanguage]);

  const sourceLabel = item.source.kind === 'gameText' ? GAME_SETTING_LABELS[item.source.category] : item.source.kind === 'characterVoice' || item.source.kind === 'battleVoice'
    ? item.source.kind === 'battleVoice'
      ? locale === 'zh' ? '战斗语音' : 'Battle voice'
      : locale === 'zh' ? '角色语音' : 'Character voice'
    : item.source.section === 'steps'
      ? locale === 'zh' ? '任务步骤' : 'Quest step'
      : locale === 'zh' ? '任务对白' : 'Quest dialogue';

  return <View style={styles.card}>
    <View style={styles.header}>
      <View style={styles.sourceCopy}>
        <Text style={styles.sourceLabel}>{sourceLabel}</Text>
        {content?.title ? <Text numberOfLines={1} style={styles.title}>{content.title}</Text> : null}
        {content?.speaker ? <Text numberOfLines={1} style={styles.speaker}>{locale === 'zh' ? `说话人：${content.speaker}` : `Speaker: ${content.speaker}`}</Text> : null}
        {item.source.kind === 'gameText' ? <TouchableOpacity accessibilityRole={(Platform.OS as string) === 'harmony' ? 'button' : 'link'} onPress={() => router.push({ pathname: '/game-text', params: { sourceKey: savedSentenceSourceKey(item.source) } })}><Text style={styles.audioButtonText}>{locale === 'zh' ? '查看原文 ›' : 'View full text ›'}</Text></TouchableOpacity>
          : item.source.kind === 'quest' ? <TouchableOpacity accessibilityRole={(Platform.OS as string) === 'harmony' ? 'button' : 'link'} onPress={openSource}><Text style={styles.audioButtonText}>{locale === 'zh' ? '打开任务全文 ›' : 'Open full quest ›'}</Text></TouchableOpacity>
            : <TouchableOpacity accessibilityRole={(Platform.OS as string) === 'harmony' ? 'button' : 'link'} onPress={openSource}><Text style={styles.audioButtonText}>{locale === 'zh' ? `打开${item.source.kind === 'battleVoice' ? '战斗语音' : '角色语音'}全文 ›` : `Open full ${item.source.kind === 'battleVoice' ? 'battle' : 'character'} voice text ›`}</Text></TouchableOpacity>}
      </View>
      <TouchableOpacity
        accessibilityRole="button"
        accessibilityLabel={locale === 'zh' ? '取消收藏句子' : 'Remove saved sentence'}
        accessibilityState={{ selected: true, disabled: removing }}
        disabled={removing}
        onPress={onRemove}
        style={styles.removeButton}
      ><FavoriteIcon selected loading={removing} /></TouchableOpacity>
    </View>
    {content ? <>
      <View style={styles.dialogueLine}>
        <SentencePressable
          accessibilityHint={locale === 'zh' ? '长按选择句子中的单词' : 'Long press to select a word'}
          onLongPress={openWordPanel}
          style={styles.englishPressable}
        >
          <Text style={styles.english}>{display?.primary || `本地未收录这句的${display?.label ?? ''}文本。`}</Text>
        </SentencePressable>
        {audioDialogId !== null && currentAudioAvailability?.available ? <SavedVoiceAudioButton
          key={audioTargetKey ?? String(audioDialogId)}
          dialogue={{ id: audioDialogId, language: voiceLanguage }}
          locale={locale}
          onErrorChange={reportAudioPlaybackError}
        /> : null}
        {voiceAudioTargetKey && item.source.kind === 'characterVoice' ? <SavedVoiceAudioButton
          key={voiceAudioTargetKey}
          uri={getCharacterVoiceAudioUrl(item.source.characterId, item.source.lineId, voiceLanguage)}
          locale={locale}
          onErrorChange={reportAudioPlaybackError}
        /> : null}
        {voiceAudioTargetKey && item.source.kind === 'battleVoice' ? <SavedVoiceAudioButton
          key={voiceAudioTargetKey}
          uri={getBattleVoiceAudioUrl(item.source.characterId, item.source.lineId, voiceLanguage)}
          locale={locale}
          onErrorChange={reportAudioPlaybackError}
        /> : null}
        {audioDialogId !== null && !currentAudioAvailability ? <ActivityIndicator
          accessibilityLabel={locale === 'zh' ? '正在检查配音' : 'Checking voice audio'}
          size="small"
          color={colors.primary}
          style={styles.audioAvailabilityLoading}
        /> : null}
      </View>
      {!!display?.translation && <Text selectable style={styles.chinese}>{display.translation}</Text>}
      {(item.source.kind === 'characterVoice' || item.source.kind === 'battleVoice') && !content.voiceAudioAvailable ? <Text style={styles.noAudio}>{locale === 'zh' ? '这条语音只有文本，暂无可播放音频。' : 'This voice line has text but no playable audio.'}</Text> : null}
      {currentAudioPlaybackError ? <Text accessibilityLiveRegion="polite" style={styles.audioError}>
        {locale === 'zh' ? `配音加载失败：${currentAudioPlaybackError}。点击同一行的播放图标重试。` : `Could not load voice audio: ${currentAudioPlaybackError}. Tap the play icon to retry.`}
      </Text> : null}
      {audioDialogId !== null && currentAudioAvailability?.error ? <View style={styles.audioControls}>
        <Text accessibilityLiveRegion="polite" style={styles.audioError}>{locale === 'zh' ? `配音信息读取失败：${currentAudioAvailability.error}` : `Could not read voice availability: ${currentAudioAvailability.error}`}</Text>
        <TouchableOpacity onPress={() => setAudioAvailabilityAttempt((attempt) => attempt + 1)} style={styles.audioRetryButton}>
          <Text style={styles.audioButtonText}>{locale === 'zh' ? '重试' : 'Retry'}</Text>
        </TouchableOpacity>
      </View> : null}
    </> : content === undefined ? <View style={styles.loading}><ActivityIndicator size="small" color={colors.primary} /></View>
      : <Text style={styles.unavailable}>{loadError || (locale === 'zh'
        ? '本地内容中暂时找不到这句话，请先同步原神内容后重试。'
        : 'This line is not available in local content. Sync Genshin content and try again.')}</Text>}
    <Text style={styles.date}>{locale === 'zh' ? '收藏于 ' : 'Saved '}{new Date(item.createdAt).toLocaleDateString(locale === 'zh' ? 'zh-CN' : 'en-US')}</Text>
    {wordPanelSentence ? <SentenceWordPanel sentence={wordPanelSentence} onClose={() => setWordPanelSentence(null)} /> : null}
  </View>;
}

const createStyles = (colors: ThemePalette) => StyleSheet.create({
  card: { padding: spacing.md, borderRadius: borderRadius.lg, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, ...shadows.sm },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginBottom: spacing.sm },
  sourceCopy: { flex: 1, gap: 2 },
  sourceLabel: { color: colors.primary, fontSize: typography.sizes.xs, fontWeight: typography.weights.semibold },
  title: { color: colors.mutedForeground, fontSize: typography.sizes.xs },
  speaker: { color: colors.mutedForeground, fontSize: typography.sizes.xs },
  removeButton: { width: 34, height: 34, alignItems: 'center', justifyContent: 'center' },
  dialogueLine: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  englishPressable: { flex: 1 },
  audioControls: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: spacing.xs },
  audioButtonText: { color: colors.primary, fontSize: typography.sizes.xs, fontWeight: typography.weights.semibold },
  audioRetryButton: { paddingHorizontal: spacing.sm, paddingVertical: spacing.xs, borderRadius: borderRadius.md, backgroundColor: colors.primarySoft },
  audioError: { flexShrink: 1, color: colors.error, fontSize: typography.sizes.xs, lineHeight: 18 },
  audioAvailabilityLoading: { marginTop: spacing.xs },
  noAudio: { marginTop: spacing.xs, color: colors.mutedForeground, fontSize: typography.sizes.xs, lineHeight: 18 },
  english: { color: colors.foreground, fontSize: typography.sizes.base, lineHeight: 25 },
  chinese: { marginTop: spacing.xs, color: colors.mutedForeground, fontSize: typography.sizes.sm, lineHeight: 22 },
  loading: { minHeight: 58, alignItems: 'center', justifyContent: 'center' },
  unavailable: { padding: spacing.sm, borderRadius: borderRadius.md, backgroundColor: colors.errorLight, color: colors.error, fontSize: typography.sizes.xs, lineHeight: 18 },
  date: { marginTop: spacing.sm, color: colors.mutedForeground, fontSize: 10 },
});
