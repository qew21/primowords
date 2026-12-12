import AsyncStorage from '@react-native-async-storage/async-storage';

// Preserve the existing preference when switching between quests and reading material.
export const QUEST_AUDIO_RATE_KEY = 'questAudioPlaybackRate';
export const QUEST_AUDIO_RATES = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2] as const;

const listeners = new Set<(rate: number) => void>();

export function subscribePlaybackRate(callback: (rate: number) => void) {
  listeners.add(callback);
  return () => { listeners.delete(callback); };
}

export async function savePlaybackRate(rate: number) {
  if (!QUEST_AUDIO_RATES.some(value => value === rate)) throw new Error('播放速度无效，请重新选择。');
  await AsyncStorage.setItem(QUEST_AUDIO_RATE_KEY, String(rate));
  listeners.forEach(listener => listener(rate));
}
