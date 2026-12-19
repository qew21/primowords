import { readVoicePlaybackRate, VoicePlaybackRateError } from '../lib/voice-playback-rate';
import { actionFailure } from '../lib/action-message';
import { ensureShortPlaybackAudioMode } from '../lib/playback-audio-mode';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MutableRefObject } from 'react';
import { AppState } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import * as Speech from '../lib/short-speech';
import type { AppLocale } from '../../shared/preferences';
import type { SelectedExample } from '../types/anki';
import { getCachedQuestAudioUri } from '../lib/quest-audio-cache';
import { getCachedRemoteAudioUri, getCachedVocabularyExampleAudioUri, isMissingRecording } from '../lib/audio-cache';
import { deviceSpeechEnabled, useExampleRecording } from '../lib/recording-availability';
import { getCharacterVoiceAudioUrl } from '../lib/api';
import { claimAudioFocus, registerAudioFocus, releaseAudioFocus } from '../lib/audio-focus';
import { DialoguePlaybackButton } from './DialoguePlaybackButton';
import { spacing } from '../theme';

export function DialogueClozeAudioButton({ word, example, beforePlay, stopRef, onStatusChange, disabled = false, locale = 'zh' }: {
  locale?: AppLocale;
  word: string;
  example: SelectedExample;
  beforePlay: () => Promise<void>;
  stopRef: MutableRefObject<() => void>;
  onStatusChange?: (message: string | null) => void;
  disabled?: boolean;
}) {
  const zh = locale === 'zh';
  const owner = useRef(Symbol('dialogue-cloze-audio'));
  const requestId = useRef(0);
  const playingRef = useRef(false);
  const loadingRef = useRef(false);
  const speechActive = useRef(false);
  const stopAudioRef = useRef<() => void>(() => {});

  // Register focus cleanup before the player's automatic native release.
  useFocusEffect(useCallback(() => {
    const subscription = AppState.addEventListener('change', state => { if (state !== 'active') stopAudioRef.current(); });
    return () => { subscription.remove(); stopAudioRef.current(); releaseAudioFocus(owner.current); };
  }, []));
  const player = useAudioPlayer(null);
  const status = useAudioPlayerStatus(player);
  const [loading, setLoading] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [synthesized, setSynthesized] = useState(false);
  const [speechStarted, setSpeechStarted] = useState(false);
  const [missingExample, setMissingExample] = useState<SelectedExample | null>(null);
  const target = example.audioTarget;
  const canPlay = useExampleRecording(word, example.exampleEn, example) && missingExample !== example;

  const stop = useCallback(() => {
    requestId.current += 1;
    player.pause();
    if (speechActive.current) {
      speechActive.current = false;
      void Speech.stop().catch(caught => { console.warn('[cloze-audio] could not stop synthesized speech', caught); });
    }
    playingRef.current = false; loadingRef.current = false;
    setLoading(false); setPlaying(false);
    releaseAudioFocus(owner.current);
  }, [player]);
  useLayoutEffect(() => {
    stopAudioRef.current = stop; stopRef.current = stop;
    return () => { requestId.current += 1; stopRef.current = () => {}; };
  }, [stop, stopRef]);
  useEffect(() => {
    const audioOwner = owner.current;
    const unregister = registerAudioFocus(audioOwner, stop);
    return () => { requestId.current += 1; releaseAudioFocus(audioOwner); unregister(); };
  }, [stop]);
  useEffect(() => {
    if (status.didJustFinish) { playingRef.current = false; setPlaying(false); releaseAudioFocus(owner.current); }
  }, [status.didJustFinish]);
  useEffect(() => {
    const speechMessage = zh ? '原声暂不可用，已改为系统朗读' : 'Recording unavailable. Using text to speech.';
    onStatusChange?.(error || (speechStarted ? speechMessage : null));
  }, [error, onStatusChange, speechStarted, zh]);

  const play = async () => {
    if (!canPlay || loadingRef.current || disabled) return;
    if (playingRef.current) { stop(); return; }
    const request = ++requestId.current;
    loadingRef.current = true; setLoading(true); setError(null); setSpeechStarted(false); setSynthesized(false);
    try {
      // Exercise answers are English, regardless of the reading voice setting.
      let uri: string | null;
      let recordingError: unknown;
      try {
        uri = target?.type === 'quest'
          ? await getCachedQuestAudioUri(target.dialogId, 'en-US', 10_000)
          : target?.type === 'character'
            ? await getCachedRemoteAudioUri(`character:${target.characterId}:${target.lineId}`, getCharacterVoiceAudioUrl(target.characterId, target.lineId, 'en-US'), 10_000)
            : await getCachedVocabularyExampleAudioUri(word, example.exampleEn, example.questTarget);
      } catch (caught) {
        recordingError = caught;
        uri = null;
      }
      if (request !== requestId.current) return;
      if (!uri && !deviceSpeechEnabled) {
        if (recordingError && !isMissingRecording(recordingError)) throw recordingError;
        setMissingExample(example);
        console.warn('[cloze-audio] recording is unavailable', recordingError);
        return;
      }
      // Match study cards: original/cached generated audio first, then device
      // speech. A switch to device synthesis is visible and logged on failure.
      const rate = await readVoicePlaybackRate();
      if (request !== requestId.current) return;
      await beforePlay();
      if (request !== requestId.current) return;
      claimAudioFocus(owner.current);
      const modeChange = ensureShortPlaybackAudioMode();
      if (modeChange) await modeChange;
      if (request !== requestId.current) return;
      playingRef.current = true; setPlaying(true);
      setSynthesized(!uri);
      if (uri) {
        player.replace({ uri });
        player.setPlaybackRate(rate, 'high');
        player.play();
      } else {
        if (recordingError) {
          console.warn('[cloze-audio] recording unavailable; using synthesized speech', recordingError);
        } else {
          console.warn('[cloze-audio] example audio is not indexed; using synthesized speech', { word });
        }
        speechActive.current = true;
        const finished = () => {
          if (request !== requestId.current) return;
          speechActive.current = false; playingRef.current = false; setPlaying(false); releaseAudioFocus(owner.current);
        };
        Speech.speak(example.exampleEn, {
          language: 'en-US', rate,
          onStart: () => { if (request === requestId.current) setSpeechStarted(true); },
          onDone: finished, onStopped: finished,
          onError: caught => {
            if (request !== requestId.current) return;
            finished(); setError(actionFailure(caught, zh ? '朗读失败，请重试。' : 'Text to speech failed. Try again.'));
          },
        });
      }
    } catch (caught) {
      if (request === requestId.current) {
        playingRef.current = false; setPlaying(false); releaseAudioFocus(owner.current);
        setError(actionFailure(caught, caught instanceof VoicePlaybackRateError
          ? caught.messageFor(!zh) : zh ? '暂时无法播放，请点击播放键重试。' : 'Tap play to retry.'));
      }
    } finally {
      if (request === requestId.current) { loadingRef.current = false; setLoading(false); }
    }
  };

  const mainline = example.questTarget?.taskType === 'AQ';
  const original = Boolean(target) && !synthesized;
  if (!canPlay) return null;
  return <DialoguePlaybackButton
    isPlaying={playing}
    loading={loading}
    disabled={disabled}
    source={synthesized ? 'speech' : 'recording'}
    accessibilityLabel={playing ? (zh ? '停止播放' : 'Stop playback')
      : synthesized ? (zh ? '系统朗读例句' : 'Read example aloud')
      : !original ? (zh ? '播放例句配音' : 'Play example audio')
      : mainline ? (zh ? '播放主线任务例句原声' : 'Play original Archon Quest audio')
      : (zh ? '播放例句原声' : 'Play original recording')}
    onPress={() => { void play(); }}
    style={{ marginLeft: spacing.xs }}
  />;
}
