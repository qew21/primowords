import { useCallback, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { claimAudioFocus, registerAudioFocus, releaseAudioFocus } from '../lib/audio-focus';
import { getCachedQuestAudioUri } from '../lib/quest-audio-cache';
import { DialoguePlaybackButton } from './DialoguePlaybackButton';
import type { SentencePlaybackButtonProps } from '../lib/sentence-playback';

export function SavedVoiceAudioButton({ uri, dialogue, locale, playbackRate = 1, onErrorChange }: SentencePlaybackButtonProps) {
  const owner = useRef(Symbol('saved-sentence-audio'));
  const requestId = useRef(0);
  const player = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(false);

  const stop = useCallback(() => {
    requestId.current += 1;
    const audio = player.current;
    player.current = null;
    if (audio) {
      audio.onended = null;
      audio.onerror = null;
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
    }
    setPlaying(false);
    setLoading(false);
    releaseAudioFocus(owner.current);
  }, []);

  useFocusEffect(useCallback(() => {
    const unregister = registerAudioFocus(owner.current, stop);
    return () => {
      stop();
      unregister();
    };
  }, [stop]));

  const togglePlayback = useCallback(async () => {
    if (loading) return;
    if (playing) {
      stop();
      return;
    }

    claimAudioFocus(owner.current);
    const request = ++requestId.current;
    onErrorChange(null);
    setLoading(true);
    const fallbackError = locale === 'zh' ? '配音播放失败，请重试' : 'Could not play voice audio';
    try {
      const source = dialogue ? await getCachedQuestAudioUri(dialogue.id, dialogue.language) : uri;
      if (request !== requestId.current) return;
      if (!source) throw new Error(locale === 'zh' ? '这句配音的地址缺失。' : 'Voice audio is unavailable.');
      const audio = new Audio(source);
      player.current = audio;
      audio.defaultPlaybackRate = playbackRate;
      audio.playbackRate = playbackRate;
      audio.onended = stop;
      audio.onerror = () => {
        if (request !== requestId.current) return;
        stop();
        onErrorChange(fallbackError);
      };
      await audio.play();
      if (request === requestId.current) setPlaying(true);
    } catch (error) {
      if (request !== requestId.current) return;
      stop();
      onErrorChange(error instanceof Error ? error.message : fallbackError);
    } finally {
      if (request === requestId.current) setLoading(false);
    }
  }, [dialogue, loading, locale, onErrorChange, playbackRate, playing, stop, uri]);

  return <DialoguePlaybackButton
    isPlaying={playing}
    loading={loading}
    accessibilityLabel={locale === 'zh' ? (playing ? '停止语音' : '播放语音') : (playing ? 'Stop voice audio' : 'Play voice audio')}
    onPress={togglePlayback}
  />;
}
