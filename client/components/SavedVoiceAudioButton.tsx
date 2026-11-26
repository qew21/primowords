import { ensureShortPlaybackAudioMode } from '../lib/playback-audio-mode';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import { useFocusEffect } from 'expo-router';
import { claimAudioFocus, registerAudioFocus, releaseAudioFocus } from '../lib/audio-focus';
import { DialoguePlaybackButton } from './DialoguePlaybackButton';

export function SavedVoiceAudioButton({ uri, locale, onErrorChange }: {
  uri: string;
  locale: 'zh' | 'en';
  onErrorChange: (error: string | null) => void;
}) {
  const owner = useRef(Symbol('saved-character-voice-audio'));
  const stopAudioRef = useRef<() => void>(() => {});
  const requestId = useRef(0);

  // Register blur cleanup before useAudioPlayer so pause runs before native release.
  useFocusEffect(useCallback(() => () => {
    stopAudioRef.current();
    releaseAudioFocus(owner.current);
  }, []));

  const player = useAudioPlayer(null);
  const status = useAudioPlayerStatus(player);
  const [started, setStarted] = useState(false);

  const stop = useCallback(() => {
    requestId.current += 1;
    player.pause();
    setStarted(false);
    releaseAudioFocus(owner.current);
  }, [player]);
  useLayoutEffect(() => {
    stopAudioRef.current = stop;
  }, [stop]);

  useEffect(() => {
    const audioOwner = owner.current;
    const unregister = registerAudioFocus(audioOwner, stop);
    return () => {
      releaseAudioFocus(audioOwner);
      unregister();
    };
  }, [stop]);

  useEffect(() => {
    if (status.didJustFinish) {
      setStarted(false);
      releaseAudioFocus(owner.current);
    }
  }, [status.didJustFinish]);

  const togglePlayback = useCallback(async () => {
    if (started) {
      stop();
      return;
    }
    claimAudioFocus(owner.current);
    onErrorChange(null);
    const request = ++requestId.current;
    try {
      const modeChange = ensureShortPlaybackAudioMode();
      if (modeChange) await modeChange;
      if (request !== requestId.current) return;
      player.replace(uri);
      player.play();
      setStarted(true);
    } catch (caught) {
      if (request !== requestId.current) return;
      releaseAudioFocus(owner.current);
      onErrorChange(caught instanceof Error ? caught.message : (locale === 'zh' ? '配音播放失败，请重试' : 'Could not play voice audio'));
    }
  }, [locale, onErrorChange, player, started, stop, uri]);

  return <DialoguePlaybackButton
    isPlaying={started}
    accessibilityLabel={locale === 'zh' ? (started ? '停止语音' : '播放语音') : (started ? 'Stop voice audio' : 'Play voice audio')}
    onPress={togglePlayback}
  />;
}
