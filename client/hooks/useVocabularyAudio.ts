import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { useFocusEffect } from 'expo-router';
import type { SelectedExample } from '../types/anki';
import { claimAudioFocus, registerAudioFocus, releaseAudioFocus } from '../lib/audio-focus';
import { getLocalAudioUri } from '../lib/audio-cache';
import { studyExampleAudioUri } from '../lib/study-example-audio';
import { ensureShortPlaybackAudioMode } from '../lib/playback-audio-mode';
import { publicClientConfig } from '../lib/public-client-config';
import { deviceSpeechEnabled } from '../lib/recording-availability';
import * as Speech from '../lib/short-speech';
import { readVoicePlaybackRate, VoicePlaybackRateError } from '../lib/voice-playback-rate';
import { recordAppLog } from '../lib/app-logger';
import { useVocabularyPlayer } from './useVocabularyPlayer';

export type ExampleAudio = Pick<SelectedExample, 'exampleEn' | 'audioTarget' | 'questTarget'>;
type Request = { id: string; word: string; example?: ExampleAudio };

export function useVocabularyAudio(english: boolean, scope: string) {
  const owner = useRef(Symbol('vocabulary-audio')).current;
  const active = useRef<Request | null>(null);
  const [playing, setPlaying] = useState<string | null>(null);
  const [loading, setLoading] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [missing, setMissing] = useState<ReadonlySet<string>>(() => new Set());
  const stopRef = useRef<() => void>(() => {});
  const stop = useCallback(() => stopRef.current(), []);

  // Register blur before Expo's automatic player release. Never pause after release.
  useFocusEffect(useCallback(() => stop, [stop]));
  const finish = useCallback((error?: unknown) => {
    if (!active.current) return;
    if (error) {
      recordAppLog('warn', ['[vocabulary] playback', error]);
      setProblem(error instanceof VoicePlaybackRateError ? error.messageFor(english)
        : english ? 'Could not play audio. Tap play to retry.' : '音频播放失败，请点播放按钮重试。');
    }
    active.current = null;
    setPlaying(null);
    setLoading(null);
    releaseAudioFocus(owner);
  }, [english, owner]);
  const player = useVocabularyPlayer(finish);
  stopRef.current = () => {
    if (!active.current) return;
    finish();
    player.pause();
    if (deviceSpeechEnabled) void Speech.stop();
  };
  useEffect(() => registerAudioFocus(owner, stop), [owner, stop]);
  useEffect(() => {
    stop();
    setProblem(null);
  }, [scope, stop]);

  const toggle = async (request: Request) => {
    const same = active.current?.id === request.id;
    stop();
    if (same) return;
    const { id, word, example } = request;
    claimAudioFocus(owner);
    active.current = request;
    setProblem(null);
    setLoading(id);
    const current = () => active.current === request;
    try {
      if (deviceSpeechEnabled) await Speech.stop();
      if (!current()) return;
      const rate = example ? await readVoicePlaybackRate() : 1;
      if (!current()) return;
      await ensureShortPlaybackAudioMode();
      if (!current()) return;
      let uri: string | null = null;
      if (!example) uri = await getLocalAudioUri('', word);
      else if (!(Platform.OS === 'web' && publicClientConfig.localMode)) {
        try {
          uri = await studyExampleAudioUri(word, example.exampleEn, example.audioTarget, example.questTarget);
        } catch (error) {
          if (!current()) return;
          if (!deviceSpeechEnabled) throw error;
          recordAppLog('warn', ['[vocabulary] example recording failed', error]);
          setProblem(english ? 'Recording unavailable. Using device speech.' : '原声不可用，正在使用系统朗读。');
        }
      }
      if (!current()) return;
      setLoading(null);
      setPlaying(id);
      if (uri) {
        player.play(uri, rate);
      } else if (deviceSpeechEnabled) {
        const done = () => { if (current()) finish(); };
        Speech.speak(example?.exampleEn ?? word, {
          language: 'en-US', rate: example ? rate : 0.9, onDone: done, onStopped: done,
          onError: error => { if (current()) finish(error); },
        });
      } else {
        if (!example) setMissing(previous => new Set(previous).add(word));
        finish(new Error('No recording available'));
      }
    } catch (error) {
      if (current()) finish(error);
    }
  };
  return { playing, loading, problem, missing, stop, toggle };
}
