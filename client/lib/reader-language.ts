import type { AppLocale } from '../../shared/preferences';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { voiceLanguageOption, type GameVoiceLanguage, type VoiceLanguagePreference } from './voice-preferences';
import { QUEST_READER_LANGUAGE_KEY, type QuestReaderLanguage } from './quest-reader';

export type ReaderLanguageMode = QuestReaderLanguage;
const listeners = new Set<(language: ReaderLanguageMode) => void>();

export async function readReaderLanguagePreference(): Promise<ReaderLanguageMode | null> {
  // Reuse the task reader key so existing installations keep their choice.
  const value = await AsyncStorage.getItem(QUEST_READER_LANGUAGE_KEY);
  if (value === null || value === 'en' || value === 'zh' || value === 'both' || value === 'ja' || value === 'ko' || value === 'none') return value;
  throw new Error('已保存的阅读语言无效，请重新选择阅读语言。');
}

export async function saveReaderLanguagePreference(language: ReaderLanguageMode) {
  await AsyncStorage.setItem(QUEST_READER_LANGUAGE_KEY, language);
  listeners.forEach((listener) => listener(language));
}

export function subscribeReaderLanguage(listener: (language: ReaderLanguageMode) => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}


export function voiceReaderLanguageOptions(voiceLanguage: VoiceLanguagePreference, hasAudio: boolean, locale: AppLocale = 'zh'): Array<{ mode: ReaderLanguageMode; label: string }> {
  const english = locale === 'en';
  const { text, short } = voiceLanguageOption(voiceLanguage);
  return [
    { mode: 'zh', label: english ? 'ZH' : '中' }, { mode: text, label: english ? text.toUpperCase() : short }, { mode: 'both', label: english ? 'Both' : '双语' },
    ...(hasAudio ? [{ mode: 'none' as const, label: english ? 'Audio' : '盲听' }] : []),
  ];
}

export function voiceReaderDisplayLanguage(language: ReaderLanguageMode, voiceLanguage: VoiceLanguagePreference, hasAudio: boolean): ReaderLanguageMode {
  if (language === 'zh' || language === 'both' || (language === 'none' && hasAudio)) return language;
  return voiceLanguageOption(voiceLanguage).text;
}

export function readerAudioLanguage(language: ReaderLanguageMode, voiceLanguage: VoiceLanguagePreference): GameVoiceLanguage {
  return language === 'zh' ? 'zh-CN' : voiceLanguage;
}
