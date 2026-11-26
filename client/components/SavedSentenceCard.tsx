import { ensureShortPlaybackAudioMode } from '../lib/playback-audio-mode';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import { useFocusEffect, useRouter } from 'expo-router';
import type { SavedSentenceRef } from '../../shared/saved-sentences';
import { savedSentenceSourceKey } from '../../shared/saved-sentences';
import { GAME_SETTING_LABELS } from '../lib/game-content-search';
import { resolveSavedSentenceContent, type SavedSentenceContent } from '../lib/saved-sentence-content';
import { getAvailableQuestAudioIds } from '../lib/quest-audio-availability';
import { getCachedQuestAudioUri } from '../lib/quest-audio-cache';
import { getBattleVoiceAudioUrl, getCharacterVoiceAudioUrl } from '../lib/api';
import { createQuestOpenRequestId } from '../lib/navigation';
import { claimAudioFocus, registerAudioFocus, releaseAudioFocus } from '../lib/audio-focus';
import type { VoiceLanguagePreference } from '../lib/voice-preferences';
import { useThemeStyles, useAppTheme } from './AppThemeProvider';
import { DialoguePlaybackButton } from './DialoguePlaybackButton';
import { SavedVoiceAudioButton } from './SavedVoiceAudioButton';
import { SentenceWordPanel, type SentenceContext } from './SentenceWordPanel';
import { FavoriteIcon } from './FavoriteIcon';
import { borderRadius, shadows, spacing, typography, type ThemePalette } from '../theme';

function SavedQuestAudioButton({ dialogId, locale, voiceLanguage, onErrorChange }: {
  dialogId: number;
  locale: 'zh' | 'en';
  voiceLanguage: VoiceLanguagePreference;
  onErrorChange: (error: string | null) => void;
}) {
  const owner = useRef(Symbol('saved-quest-sentence-audio'));
  const requestId = useRef(0);
  const stopAudioRef = useRef<() => void>(() => {});

  // Pause while the screen is still focused, before useAudioPlayer releases its native player.
  useFocusEffect(useCallback(() => () => {
    stopAudioRef.current();
    releaseAudioFocus(owner.current);
  }, []));

  const player = useAudioPlayer(null);
  const status = useAudioPlayerStatus(player);
  const [loading, setLoading] = useState(false);
  const [started, setStarted] = useState(false);

  const stop = useCallback(() => {
    requestId.current += 1;
    player.pause();
    setLoading(false);
    setStarted(false);
  }, [player]);
  useLayoutEffect(() => {
    stopAudioRef.current = stop;
  }, [stop]);

  useEffect(() => {
    const audioOwner = owner.current;
    const unregister = registerAudioFocus(audioOwner, stop);
    return () => {
      requestId.current += 1;
      releaseAudioFocus(audioOwner);
      unregister();
    };
  }, [stop]);

  useEffect(() => {
    if (status.didJustFinish) setStarted(false);
  }, [status.didJustFinish]);

  const togglePlayback = useCallback(async () => {
    if (loading) return;
    if (started) {
      stop();
      return;
    }
    claimAudioFocus(owner.current);
    const request = ++requestId.current;
    setLoading(true);
    onErrorChange(null);
    try {
      const uri = await getCachedQuestAudioUri(dialogId, voiceLanguage);
      const modeChange = ensureShortPlaybackAudioMode();
      if (modeChange) await modeChange;
      if (request !== requestId.current) return;
      player.replace({ uri });
      player.play();
      setStarted(true);
    } catch (caught) {
      if (request === requestId.current) {
        onErrorChange(caught instanceof Error ? caught.message : (locale === 'zh' ? '配音加载失败，请重试' : 'Could not load voice audio'));
      }
    } finally {
      if (request === requestId.current) setLoading(false);
    }
  }, [dialogId, loading, locale, onErrorChange, player, started, stop, voiceLanguage]);

  return <DialoguePlaybackButton
    isPlaying={started}
    loading={loading}
    accessibilityLabel={locale === 'zh' ? (started ? '停止配音' : '播放配音') : (started ? 'Stop voice audio' : 'Play voice audio')}
    onPress={() => void togglePlayback()}
  />;
}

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
  const requestKey = `${savedSentenceSourceKey(item.source)}:${locale}`;
  const currentResolution = resolution?.key === requestKey ? resolution : null;
  const content = currentResolution?.content;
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
    void resolveSavedSentenceContent(item.source, locale).then((result) => {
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
  }, [item.source, locale, requestKey]);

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
        <Pressable
          accessibilityHint={locale === 'zh' ? '长按选择句子中的单词' : 'Long press to select a word'}
          delayLongPress={350}
          onLongPress={openWordPanel}
          style={styles.englishPressable}
        >
          <Text style={styles.english}>{content.en}</Text>
        </Pressable>
        {audioDialogId !== null && currentAudioAvailability?.available ? <SavedQuestAudioButton
          key={audioTargetKey ?? String(audioDialogId)}
          dialogId={audioDialogId}
          locale={locale}
          voiceLanguage={voiceLanguage}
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
      {!!content.zh && <Text selectable style={styles.chinese}>{content.zh}</Text>}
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
