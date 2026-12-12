import { useCallback, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { createNarrationPlayer, readingNarration, type Narration, type Playback, type Voice } from '../lib/reading-audio';
import { QUEST_AUDIO_RATE_KEY, QUEST_AUDIO_RATES, savePlaybackRate } from '../lib/reader-playback-rate';

export function useReadingNarration(id: string, revision: string, chapterId: string, enabled = true) {
  let voice: Narration | null = null;
  let issue = '';
  try {
    if (enabled && Platform.OS === 'web') voice = readingNarration(id, revision, chapterId);
  } catch (error) {
    issue = error instanceof Error ? error.message : String(error);
  }
  const [state, setState] = useState<Playback | null>(null);
  const [rate, setRate] = useState(1);
  const [rateError, setRateError] = useState('');
  const rateRequest = useRef(0);
  const player = useRef<ReturnType<typeof createNarrationPlayer> | null>(null);
  const applyRate = useCallback((next: number) => {
    if (!player.current) return false;
    if (!QUEST_AUDIO_RATES.some(value => value === next)) {
      setRateError('播放速度无效，请重新选择。');
      return false;
    }
    try {
      player.current.setRate(next);
      setRate(next);
      setRateError('');
      return true;
    } catch {
      setRateError('无法调整播放速度，请重新选择。');
      return false;
    }
  }, []);
  useFocusEffect(useCallback(() => {
    setState(null);
    setRate(1);
    setRateError('');
    if (!voice) return;
    const session = createNarrationPlayer(voice, setState);
    player.current = session;
    // Quests and books share this preference. A later manual choice takes
    // priority even if the storage read has not resolved yet.
    const request = ++rateRequest.current;
    void AsyncStorage.getItem(QUEST_AUDIO_RATE_KEY).then(raw => {
      if (request === rateRequest.current) applyRate(raw === null ? 1 : Number(raw));
    }).catch(() => {
      if (request === rateRequest.current) setRateError('读取播放速度失败，请重新选择。');
    });
    return () => {
      rateRequest.current++;
      session.dispose();
      player.current = null;
    };
  }, [voice, applyRate]));
  const chooseRate = useCallback((next: number) => {
    if (!applyRate(next)) return;
    const request = ++rateRequest.current;
    void savePlaybackRate(next).catch(() => {
      if (request === rateRequest.current) setRateError('速度已切换，但未能保存，请重新选择。');
    });
  }, [applyRate]);
  const active = state?.phase === 'playing' || state?.phase === 'loading';
  return {
    voice, state, active, rate, chooseRate,
    error: (state?.phase === 'error' ? '第 ' + (state.position + 1) + ' 段原声加载失败，请点播放重试。' : issue) + rateError,
    stop: () => player.current?.stop(),
    single: (language: Voice, position: number) => player.current?.single(language, position),
    changeVoice: (language: Voice) => player.current?.changeVoice(language),
    toggle: (language: Voice, start: number, end: number) => player.current?.toggle(language, start, end),
    play: (language: Voice, start: number, end: number) => player.current?.play(language, start, end),
  };
}
