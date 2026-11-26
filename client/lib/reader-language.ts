import AsyncStorage from '@react-native-async-storage/async-storage';
import { QUEST_READER_LANGUAGE_KEY, type QuestReaderLanguage } from './quest-reader';

export type ReaderLanguageMode = QuestReaderLanguage;
const listeners = new Set<(language: ReaderLanguageMode) => void>();

export async function readReaderLanguagePreference(): Promise<ReaderLanguageMode | null> {
  // Reuse the task reader key so existing installations keep their choice.
  const value = await AsyncStorage.getItem(QUEST_READER_LANGUAGE_KEY);
  if (value === null || value === 'en' || value === 'zh' || value === 'both' || value === 'ja' || value === 'none') return value;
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


// Only readers with audio offer blind listening; the original text languages
// and Japanese visibility stay unchanged. Blind listening is always last.
export function voiceReaderLanguageOptions(japaneseEnabled: boolean, hasAudio: boolean): Array<{ mode: ReaderLanguageMode; label: string }> {
  return [
    { mode: 'en', label: 'EN' }, { mode: 'zh', label: '中' }, { mode: 'both', label: '双语' },
    ...(japaneseEnabled ? [{ mode: 'ja' as const, label: '日' }] : []),
    ...(hasAudio ? [{ mode: 'none' as const, label: '盲听' }] : []),
  ];
}

// A saved audio-only mode must never hide a reader that has no audio.
export function voiceReaderDisplayLanguage(language: ReaderLanguageMode, japaneseEnabled: boolean, hasAudio: boolean): ReaderLanguageMode {
  return language === 'none' && !hasAudio ? (japaneseEnabled ? 'ja' : 'en') : language;
}
