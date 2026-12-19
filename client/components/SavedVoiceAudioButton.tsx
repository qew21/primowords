import { readVoicePlaybackRate, VoicePlaybackRateError } from '../lib/voice-playback-rate';
import { actionFailure } from '../lib/action-message';
import { ensureShortPlaybackAudioMode } from '../lib/playback-audio-mode';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import { useFocusEffect } from 'expo-router';
import { claimAudioFocus, registerAudioFocus, releaseAudioFocus } from '../lib/audio-focus';
import { DialoguePlaybackButton } from './DialoguePlaybackButton';
import { getCachedQuestAudioUri } from '../lib/quest-audio-cache';
import type { SentencePlaybackButtonProps } from '../lib/sentence-playback';

export function SavedVoiceAudioButton({ uri, dialogue, locale, onErrorChange }: SentencePlaybackButtonProps) {
  const owner = useRef(Symbol('saved-sentence-audio'));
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
  const [loading, setLoading] = useState(false);

  const stop = useCallback(() => {
    requestId.current += 1;
    player.pause();
    setLoading(false);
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
      requestId.current += 1;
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
    if (loading) return;
    if (started) {
      stop();
      return;
    }
    claimAudioFocus(owner.current);
    onErrorChange(null);
    const request = ++requestId.current;
    setLoading(true);
    try {
      const source = dialogue ? await getCachedQuestAudioUri(dialogue.id, dialogue.language) : uri;
      const modeChange = ensureShortPlaybackAudioMode();
      if (modeChange) await modeChange;
      const rate = await readVoicePlaybackRate();
      if (request !== requestId.current) return;
      if (!source) throw new Error(locale === 'zh' ? '这句配音的地址缺失。' : 'Voice audio is unavailable.');
      player.replace(source);
      player.setPlaybackRate(rate, 'high');
      player.play();
      setStarted(true);
    } catch (caught) {
      if (request !== requestId.current) return;
      releaseAudioFocus(owner.current);
      onErrorChange(actionFailure(caught, caught instanceof VoicePlaybackRateError
        ? caught.messageFor(locale === 'en') : locale === 'zh' ? '配音播放失败，请重试' : 'Could not play voice audio. Try again.'));
    } finally {
      if (request === requestId.current) setLoading(false);
    }
  }, [dialogue, loading, locale, onErrorChange, player, started, stop, uri]);

  return <DialoguePlaybackButton
    isPlaying={started}
    loading={loading}
    accessibilityLabel={locale === 'zh' ? (started ? '停止语音' : '播放语音') : (started ? 'Stop voice audio' : 'Play voice audio')}
    onPress={togglePlayback}
  />;
}
