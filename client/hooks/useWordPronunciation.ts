import { ensureShortPlaybackAudioMode } from '../lib/playback-audio-mode';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import * as Speech from '../lib/short-speech';
import { getLocalAudioUri } from '../lib/audio-cache';
import { deviceSpeechEnabled, hasWordRecording } from '../lib/recording-availability';
import { claimAudioFocus, registerAudioFocus, releaseAudioFocus } from '../lib/audio-focus';
import { recordAppLog } from '../lib/app-logger';
import { publicClientConfig } from '../lib/public-client-config';

/** The same pronunciation sources as study cards, for text without a card. */
export function useWordPronunciation(
  text: string | null,
  onError: (message: string) => void,
  options: { allowBrowserSpeech?: boolean } = {},
) {
  const owner = useRef(Symbol('word-pronunciation'));
  const requestId = useRef(0);
  const active = useRef(false);
  const speechActive = useRef(false);
  const stopRef = useRef<() => void>(() => {});
  const playbackTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const recordingFailure = useRef<(() => void) | null>(null);
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const speechEnabled = Platform.OS === 'web'
    ? options.allowBrowserSpeech === true || publicClientConfig.localMode
    : deviceSpeechEnabled;

  // Blur cleanup must precede useAudioPlayer's automatic native release.
  useFocusEffect(useCallback(() => {
    const subscription = AppState.addEventListener('change', state => {
      if (state !== 'active') stopRef.current();
    });
    return () => { subscription.remove(); stopRef.current(); };
  }, []));
  const player = useAudioPlayer(null);
  const status = useAudioPlayerStatus(player);
  const [loading, setLoading] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [source, setSource] = useState<'recording' | 'speech'>('recording');
  const [missingRecording, setMissingRecording] = useState<string | null>(null);
  const available = Boolean(text && hasWordRecording(text) && text !== missingRecording);

  const clearPlaybackTimer = useCallback(() => {
    if (playbackTimer.current) clearTimeout(playbackTimer.current);
    playbackTimer.current = null;
  }, []);
  const stop = useCallback(() => {
    requestId.current += 1;
    active.current = false;
    recordingFailure.current = null;
    clearPlaybackTimer();
    player.pause();
    if (speechActive.current) {
      speechActive.current = false;
      void Speech.stop().catch(caught => recordAppLog('error', ['[word-pronunciation] could not stop device speech', caught]));
    }
    setLoading(false);
    setPlaying(false);
    releaseAudioFocus(owner.current);
  }, [clearPlaybackTimer, player]);
  useLayoutEffect(() => {
    stopRef.current = stop;
    // Layout cleanup pauses before native release even when the sheet itself
    // unmounts while its parent route remains focused. Never pause on release.
    return () => { stop(); stopRef.current = () => {}; };
  }, [stop]);
  useLayoutEffect(() => {
    stop();
    setSource('recording');
  }, [stop, text]);
  useEffect(() => {
    const audioOwner = owner.current;
    const unregister = registerAudioFocus(audioOwner, stop);
    return () => { requestId.current += 1; releaseAudioFocus(audioOwner); unregister(); };
  }, [stop]);
  useEffect(() => {
    if (status.playing || status.didJustFinish) clearPlaybackTimer();
    if (status.playbackState === 'failed') recordingFailure.current?.();
    if (status.didJustFinish && recordingFailure.current) {
      recordingFailure.current = null;
      active.current = false;
      setPlaying(false);
      releaseAudioFocus(owner.current);
    }
  }, [clearPlaybackTimer, status.didJustFinish, status.playbackState, status.playing]);

  const toggle = async () => {
    if (!text || !available) return;
    if (active.current) { stop(); return; }
    claimAudioFocus(owner.current);
    const request = ++requestId.current;
    active.current = true;
    setLoading(true);
    setSource('recording');
    onErrorRef.current('');
    const finished = () => {
      if (request !== requestId.current) return;
      active.current = false;
      speechActive.current = false;
      setPlaying(false);
      setLoading(false);
      releaseAudioFocus(owner.current);
    };
    const speak = (failure?: unknown) => {
      if (request !== requestId.current) return;
      clearPlaybackTimer();
      recordingFailure.current = null;
      if (!speechEnabled) {
        if (Platform.OS === 'web') {
          recordAppLog('warn', ['[word-pronunciation] levelled word audio unavailable; browser speech is restricted to unlevelled word selections', { word: text }, failure]);
          onErrorRef.current('此级别单词的录音暂不可用，请检查随包音频或服务器录音索引后重试。');
          finished();
          return;
        }
        if (failure) {
          recordAppLog('warn', ['[word-pronunciation] recording unavailable', { word: text }, failure]);
          onErrorRef.current('单词录音播放失败，请重试。');
        } else {
          setMissingRecording(text);
        }
        finished();
        return;
      }
      if (failure) {
        recordAppLog('error', ['[word-pronunciation] recording unavailable; using device speech', { word: text }, failure]);
        const detail = failure instanceof Error ? failure.message : String(failure);
        onErrorRef.current(`单词音频暂不可用，已改用系统发音：${detail}。可再次点击重试。`);
      }
      setSource('speech');
      setLoading(false);
      setPlaying(true);
      speechActive.current = true;
      try {
        Speech.speak(text, {
          language: 'en-US', rate: 0.9,
          onDone: finished, onStopped: finished,
          onError: caught => {
            if (request !== requestId.current) return;
            finished();
            recordAppLog('error', ['[word-pronunciation] device speech failed', { word: text }, caught]);
            onErrorRef.current('设备英语语音不可用，请检查系统语音设置后重试');
          },
        });
      } catch (caught) {
        finished();
        recordAppLog('error', ['[word-pronunciation] device speech failed', { word: text }, caught]);
        onErrorRef.current('设备英语语音不可用，请检查系统语音设置后重试');
      }
    };
    try {
      await Speech.stop();
      const modeChange = ensureShortPlaybackAudioMode();
      if (modeChange) await modeChange;
      if (request !== requestId.current) return;
      const uri = await getLocalAudioUri('', text, { timeoutMs: 10_000 });
      if (request !== requestId.current) return;
      if (!uri) { speak(); return; }
      recordingFailure.current = () => {
        player.pause();
        speak(new Error('音频播放失败，请检查音频文件或稍后重试'));
      };
      player.replace({ uri });
      player.play();
      setLoading(false);
      setPlaying(true);
      // Android's player does not publish an error event on decoder failure.
      // Keep that failure bounded and visible instead of showing stop forever.
      playbackTimer.current = setTimeout(() => recordingFailure.current?.(), 10_000);
    } catch (caught) {
      if (request !== requestId.current) return;
      player.pause();
      speak(caught);
    }
  };

  return { available, loading, playing, source, toggle, stop };
}
