import { readVoicePlaybackRate, VoicePlaybackRateError } from '../lib/voice-playback-rate';
import { actionFailure } from '../lib/action-message';
import { useCallback, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { claimAudioFocus, registerAudioFocus, releaseAudioFocus } from '../lib/audio-focus';
import { startLocalQuestSpeech } from '../lib/local-quest-speech';
import { getCachedQuestAudioUri } from '../lib/quest-audio-cache';
import { DialoguePlaybackButton } from './DialoguePlaybackButton';
import type { SentencePlaybackButtonProps } from '../lib/sentence-playback';

export function SavedVoiceAudioButton({ uri, dialogue, locale, onErrorChange }: SentencePlaybackButtonProps) {
  const owner = useRef(Symbol('saved-sentence-audio'));
  const requestId = useRef(0);
  const cancelSpeech = useRef<(() => void) | null>(null);
  const player = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(false);

  const stop = useCallback(() => {
    requestId.current += 1;
    cancelSpeech.current?.();
    cancelSpeech.current = null;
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
    const fallbackError = locale === 'zh' ? '暂时无法播放，请重试。' : 'Could not play audio. Try again.';
    try {
      if (dialogue?.speechText !== undefined) {
        if (!dialogue.speechText.trim()) throw new Error(fallbackError);
        const rate = await readVoicePlaybackRate();
        if (request !== requestId.current) return;
        cancelSpeech.current = startLocalQuestSpeech(dialogue.speechText, dialogue.language, rate, {
          onDone: () => { if (request === requestId.current) { cancelSpeech.current = null; stop(); } },
          onError: error => {
            if (request !== requestId.current) return;
            cancelSpeech.current = null;
            stop();
            onErrorChange(actionFailure(error, fallbackError));
          },
        });
        setPlaying(true);
        return;
      }
      const source = dialogue ? await getCachedQuestAudioUri(dialogue.id, dialogue.language) : uri;
      const rate = await readVoicePlaybackRate();
      if (request !== requestId.current) return;
      if (!source) throw new Error(locale === 'zh' ? '这句配音的地址缺失。' : 'Voice audio is unavailable.');
      const audio = new Audio(source);
      player.current = audio;
      audio.playbackRate = rate;
      audio.onended = stop;
      audio.onerror = () => {
        if (request !== requestId.current) return;
        const error = audio.error;
        stop();
        onErrorChange(actionFailure(error ?? 'Voice audio could not load', fallbackError));
      };
      await audio.play();
      if (request === requestId.current) setPlaying(true);
    } catch (error) {
      if (request !== requestId.current) return;
      stop();
      onErrorChange(actionFailure(error, error instanceof VoicePlaybackRateError
        ? error.messageFor(locale === 'en') : fallbackError));
    } finally {
      if (request === requestId.current) setLoading(false);
    }
  }, [dialogue, loading, locale, onErrorChange, playing, stop, uri]);

  return <DialoguePlaybackButton
    source={dialogue?.speechText !== undefined ? 'speech' : 'recording'}
    isPlaying={playing}
    loading={loading}
    accessibilityLabel={locale === 'zh' ? (playing ? '停止语音' : '播放语音') : (playing ? 'Stop voice audio' : 'Play voice audio')}
    onPress={togglePlayback}
  />;
}
