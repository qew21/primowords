import { useRef } from 'react';

// Observe media errors and interrupted play promises that expo-audio drops on Web.
export function useVocabularyPlayer(finish: (error?: Error) => void) {
  const current = useRef<HTMLAudioElement | null>(null);
  const pause = () => {
    const audio = current.current;
    current.current = null;
    if (!audio) return;
    audio.onended = audio.onerror = null;
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
  };
  return {
    pause,
    play: (uri: string, rate: number) => {
      pause();
      const audio = new Audio(uri);
      current.current = audio;
      const complete = (error?: Error) => {
        if (current.current !== audio) return;
        pause();
        finish(error);
      };
      audio.onended = () => complete();
      audio.onerror = () => complete(new Error('Recording unavailable'));
      audio.playbackRate = rate;
      void audio.play().catch(complete);
    },
  };
}
