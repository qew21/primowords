import { useCallback, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { createNarrationPlayer, readingNarration, type Narration, type Playback, type Voice } from '../lib/reading-audio';

export function useReadingNarration(id: string, revision: string, chapterId: string) {
  let voice: Narration | null = null;
  let issue = '';
  try {
    if (Platform.OS === 'web') voice = readingNarration(id, revision, chapterId);
  } catch (error) {
    issue = error instanceof Error ? error.message : String(error);
  }
  const [state, setState] = useState<Playback | null>(null);
  const player = useRef<ReturnType<typeof createNarrationPlayer> | null>(null);
  useFocusEffect(useCallback(() => {
    setState(null);
    if (!voice) return;
    const session = createNarrationPlayer(voice, setState);
    player.current = session;
    return () => {
      session.dispose();
      player.current = null;
    };
  }, [voice]));
  const active = state?.phase === 'playing' || state?.phase === 'loading';
  return {
    voice, state, active,
    error: state?.phase === 'error' ? '第 ' + (state.position + 1) + ' 段原声加载失败，请点播放重试。' : issue,
    stop: () => player.current?.stop(),
    toggle: (language: Voice, start: number, end: number) => player.current?.toggle(language, start, end),
    play: (language: Voice, start: number, end: number) => player.current?.play(language, start, end),
  };
}
