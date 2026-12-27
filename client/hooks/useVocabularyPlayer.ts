import { useEffect } from 'react';
import { useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';

export function useVocabularyPlayer(finish: (error?: Error) => void) {
  const player = useAudioPlayer(null);
  const status = useAudioPlayerStatus(player);
  useEffect(() => {
    if (status.didJustFinish) finish();
    else if (status.playbackState === 'error') finish(new Error('Audio playback failed'));
  }, [finish, status.didJustFinish, status.playbackState]);
  return {
    pause: () => player.pause(),
    play: (uri: string, rate: number) => {
      player.replace({ uri });
      player.setPlaybackRate(rate, 'high');
      player.play();
    },
  };
}
