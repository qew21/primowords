import AsyncStorage from '@react-native-async-storage/async-storage';

export const QUEST_STUDY_WORD_HIGHLIGHTS_KEY = 'questStudyWordHighlights:v1';
export const DEFAULT_QUEST_STUDY_WORD_HIGHLIGHTS = true;

type Listener = (enabled: boolean) => void;
const listeners = new Set<Listener>();

export async function readQuestStudyWordHighlights(): Promise<boolean> {
  const value = await AsyncStorage.getItem(QUEST_STUDY_WORD_HIGHLIGHTS_KEY);
  if (value === null) return DEFAULT_QUEST_STUDY_WORD_HIGHLIGHTS;
  if (value === 'true') return true;
  if (value === 'false') return false;
  throw new Error('已保存的剧情词汇标记设置无效，请恢复默认设置后重试。');
}

export async function saveQuestStudyWordHighlights(enabled: boolean) {
  await AsyncStorage.setItem(QUEST_STUDY_WORD_HIGHLIGHTS_KEY, String(enabled));
  listeners.forEach((listener) => listener(enabled));
}

export async function resetQuestStudyWordHighlights() {
  await AsyncStorage.removeItem(QUEST_STUDY_WORD_HIGHLIGHTS_KEY);
  listeners.forEach((listener) => listener(DEFAULT_QUEST_STUDY_WORD_HIGHLIGHTS));
}

export function subscribeQuestStudyWordHighlights(listener: Listener) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
