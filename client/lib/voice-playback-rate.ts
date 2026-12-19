import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useSyncExternalStore } from 'react';
import { Platform } from 'react-native';

// Keep the existing quest key. Earlier releases stored character voices
// separately, so use that choice only if the reader was never configured.
const RATE_KEY = 'questAudioPlaybackRate';
const LEGACY_CHARACTER_KEY = 'genshinCharacterVoicePlaybackRate:v1';
// The Harmony AVPlayer bridge supports 0.75× through 2×.
export const VOICE_PLAYBACK_RATES: readonly number[] = (Platform.OS as string) === 'harmony'
  ? [0.75, 1, 1.25, 1.5, 1.75, 2]
  : [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];

type RateState = number | 'error' | null;
let state: RateState = null;
let loading: Promise<number> | null = null;
const listeners = new Set<() => void>();

function publish(next: RateState) {
  if (state === next) return;
  state = next;
  listeners.forEach(listener => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export class VoicePlaybackRateError extends Error {
  messageFor(english: boolean) {
    return english
      ? 'Could not load playback speed. Retry or select a speed in Me.'
      : '无法读取播放速度，请重试或在「我的」中重新选择播放速度。';
  }
}

async function loadRate(): Promise<number> {
  try {
    const raw = await AsyncStorage.getItem(RATE_KEY) ?? await AsyncStorage.getItem(LEGACY_CHARACTER_KEY);
    if (raw === null) return 1;
    const rate = VOICE_PLAYBACK_RATES.find(value => String(value) === raw);
    if (rate === undefined) throw new Error('Invalid or unsupported playback speed');
    return rate;
  } catch (cause) {
    throw new VoicePlaybackRateError('Could not read voice playback speed', { cause });
  }
}

// Short-lived list buttons share one read. Late reads must not overwrite a
// successful selection, and a failed read can be retried on the next play.
export function readVoicePlaybackRate(): Promise<number> {
  if (typeof state === 'number') return Promise.resolve(state);
  if (!loading) {
    loading = loadRate().then(rate => {
      if (typeof state === 'number') return state;
      publish(rate);
      return rate;
    }, error => {
      if (typeof state === 'number') return state;
      publish('error');
      throw error;
    }).finally(() => { loading = null; });
  }
  return loading;
}

export async function saveVoicePlaybackRate(rate: number) {
  if (!VOICE_PLAYBACK_RATES.includes(rate)) throw new Error('Unsupported playback speed');
  await AsyncStorage.setItem(RATE_KEY, String(rate));
  publish(rate);
}

export function useVoicePlaybackRate() {
  const rate = useSyncExternalStore(subscribe, () => state, () => null);
  useEffect(() => {
    void readVoicePlaybackRate().catch(error => console.warn('[voice-speed]', error));
  }, []);
  return rate;
}

export function playbackRateLabel(rate: RateState) {
  return rate === null ? '…' : rate === 'error' ? '!' : `${rate}×`;
}
