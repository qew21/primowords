import AsyncStorage from '@react-native-async-storage/async-storage';

export const QUEST_READER_FONT_SIZE_KEY = 'questReaderFontSize:v1';
export const QUEST_READER_FONT_SIZES = [14, 15, 16, 17, 18] as const;
export type QuestReaderFontSize = typeof QUEST_READER_FONT_SIZES[number];
export const DEFAULT_QUEST_READER_FONT_SIZE: QuestReaderFontSize = 15;

type QuestReaderFontSizeListener = (fontSize: QuestReaderFontSize) => void;
const listeners = new Set<QuestReaderFontSizeListener>();

export function isQuestReaderFontSize(value: unknown): value is QuestReaderFontSize {
  return QUEST_READER_FONT_SIZES.includes(value as QuestReaderFontSize);
}

export async function getQuestReaderFontSize(): Promise<QuestReaderFontSize> {
  const value = Number(await AsyncStorage.getItem(QUEST_READER_FONT_SIZE_KEY).catch(() => null));
  return isQuestReaderFontSize(value) ? value : DEFAULT_QUEST_READER_FONT_SIZE;
}

export function saveQuestReaderFontSize(fontSize: QuestReaderFontSize) {
  listeners.forEach((listener) => listener(fontSize));
  return AsyncStorage.setItem(QUEST_READER_FONT_SIZE_KEY, String(fontSize));
}

export function subscribeQuestReaderFontSize(listener: QuestReaderFontSizeListener) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
