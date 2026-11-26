import AsyncStorage from '@react-native-async-storage/async-storage';

export const VOICE_LANGUAGE_KEY = 'voiceLanguage:v1';
export type VoiceLanguagePreference = 'en-US' | 'ja-JP';
export const DEFAULT_VOICE_LANGUAGE: VoiceLanguagePreference = 'en-US';
type VoiceLanguageListener = (language: VoiceLanguagePreference) => void;
const listeners = new Set<VoiceLanguageListener>();

export function isVoiceLanguagePreference(value: unknown): value is VoiceLanguagePreference {
  return value === 'en-US' || value === 'ja-JP';
}

export async function getVoiceLanguagePreference(): Promise<VoiceLanguagePreference> {
  const value = await AsyncStorage.getItem(VOICE_LANGUAGE_KEY).catch(() => null);
  return isVoiceLanguagePreference(value) ? value : DEFAULT_VOICE_LANGUAGE;
}

export function saveVoiceLanguagePreference(value: VoiceLanguagePreference) {
  listeners.forEach((listener) => listener(value));
  return AsyncStorage.setItem(VOICE_LANGUAGE_KEY, value);
}

export function subscribeVoiceLanguage(listener: VoiceLanguageListener) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
