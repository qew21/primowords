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
  const stored = await AsyncStorage.getItem(QUEST_READER_FONT_SIZE_KEY);
  if (stored === null) return DEFAULT_QUEST_READER_FONT_SIZE;
  const value = Number(stored);
  if (!isQuestReaderFontSize(value) || String(value) !== stored) throw new Error('Invalid dialogue text size');
  return value;
}

export async function saveQuestReaderFontSize(fontSize: QuestReaderFontSize) {
  if (!isQuestReaderFontSize(fontSize)) throw new Error('Invalid dialogue text size');
  await AsyncStorage.setItem(QUEST_READER_FONT_SIZE_KEY, String(fontSize));
  listeners.forEach((listener) => listener(fontSize));
}

export function subscribeQuestReaderFontSize(listener: QuestReaderFontSizeListener) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
