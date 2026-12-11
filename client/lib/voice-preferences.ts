import AsyncStorage from '@react-native-async-storage/async-storage';

export const VOICE_LANGUAGE_KEY = 'voiceLanguage:v1';
export const VOICE_LANGUAGE_OPTIONS = [
  { code: 'en-US', label: 'English', short: 'EN', text: 'en', chineseLabel: '英语' },
  { code: 'ja-JP', label: '日本語', short: '日', text: 'ja', chineseLabel: '日语' },
  { code: 'ko-KR', label: '한국어', short: '韩', text: 'ko', chineseLabel: '韩语' },
] as const;
export type VoiceLanguagePreference = (typeof VOICE_LANGUAGE_OPTIONS)[number]['code'];
export type GameVoiceLanguage = VoiceLanguagePreference | 'zh-CN';

export function voiceLanguageOption(language: VoiceLanguagePreference) {
  return VOICE_LANGUAGE_OPTIONS.find((option) => option.code === language)!;
}
export const DEFAULT_VOICE_LANGUAGE: VoiceLanguagePreference = 'en-US';
type VoiceLanguageListener = (language: VoiceLanguagePreference) => void;
const listeners = new Set<VoiceLanguageListener>();

export function isVoiceLanguagePreference(value: unknown): value is VoiceLanguagePreference {
  return VOICE_LANGUAGE_OPTIONS.some((option) => option.code === value);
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
