import AsyncStorage from '@react-native-async-storage/async-storage';
import { NEW_WORD_ORDERS, type NewWordOrder } from './new-word-order';

const LEGACY_VOICED_ONLY_KEY = 'studyFilter:voicedExamplesOnly:v1';
const FILTER_NON_GENSHIN_EXAMPLES_KEY = 'studyPreference:filterNonGenshinExamples:v1';
const DIFFICULTY_MODE_KEY = 'studyPreference:difficultyMode:v1';
const ANSWER_MODE_KEY = 'studyPreference:answerMode:v1';
const EXAMPLE_AUDIO_AUTOPLAY_KEY = 'studyPreference:exampleAudioAutoplay:v1';
const OXFORD_DEFINITIONS_KEY = 'studyPreference:oxfordDefinitions:v1';
const NEW_WORD_ORDER_KEY = 'studyPreference:newWordOrder:v1';
export type DifficultyMode = 'four' | 'two';
export type AnswerMode = 'after-answer' | 'skip-answer';
let cachedOxfordDefinitionsEnabled: boolean | null = null;
let oxfordDefinitionsRequest: Promise<boolean> | null = null;
const oxfordDefinitionsListeners = new Set<(enabled: boolean) => void>();

async function readBoolean(key: string) {
  return (await AsyncStorage.getItem(key)) === '1';
}
async function writeBoolean(key: string, value: boolean) {
  await AsyncStorage.setItem(key, value ? '1' : '0');
}
export const clearLegacyVoicedOnlyPreference = () => AsyncStorage.removeItem(LEGACY_VOICED_ONLY_KEY);
export const getFilterNonGenshinExamples = () => readBoolean(FILTER_NON_GENSHIN_EXAMPLES_KEY);
export const setFilterNonGenshinExamples = (value: boolean) => writeBoolean(FILTER_NON_GENSHIN_EXAMPLES_KEY, value);
export async function getDifficultyMode(): Promise<DifficultyMode> {
  const value = await AsyncStorage.getItem(DIFFICULTY_MODE_KEY);
  // `1` was written by the original implementation, which used the boolean
  // helper for this enum. Keep accepting it so existing two-button settings
  // continue to work after the storage format is corrected.
  return value === 'two' || value === '1' ? 'two' : 'four';
}
export const setDifficultyMode = (value: DifficultyMode) => AsyncStorage.setItem(DIFFICULTY_MODE_KEY, value);
export async function getAnswerMode(): Promise<AnswerMode> {
  return (await AsyncStorage.getItem(ANSWER_MODE_KEY)) === 'skip-answer' ? 'skip-answer' : 'after-answer';
}
export const setAnswerMode = (value: AnswerMode) => AsyncStorage.setItem(ANSWER_MODE_KEY, value);
export const getExampleAudioAutoplay = () => readBoolean(EXAMPLE_AUDIO_AUTOPLAY_KEY);
export const setExampleAudioAutoplay = (value: boolean) => writeBoolean(EXAMPLE_AUDIO_AUTOPLAY_KEY, value);

export async function getNewWordOrder(): Promise<NewWordOrder> {
  const value = await AsyncStorage.getItem(NEW_WORD_ORDER_KEY);
  if (value === null) return 'original';
  const order = NEW_WORD_ORDERS.find(item => item === value);
  if (!order) throw new Error('无法读取新词顺序，请在“我的”重新选择。');
  return order;
}

export const setNewWordOrder = (order: NewWordOrder) => AsyncStorage.setItem(NEW_WORD_ORDER_KEY, order);
export async function getOxfordDefinitionsEnabled(): Promise<boolean> {
  if (cachedOxfordDefinitionsEnabled !== null) return cachedOxfordDefinitionsEnabled;
  if (oxfordDefinitionsRequest) return oxfordDefinitionsRequest;
  oxfordDefinitionsRequest = (async () => {
    const value = await AsyncStorage.getItem(OXFORD_DEFINITIONS_KEY);
    if (value === null || value === '0') return false;
    if (value === '1') return true;
    throw new Error('牛津释义设置格式无效，请在“我的”重新设置。');
  })().then((enabled) => {
    cachedOxfordDefinitionsEnabled = enabled;
    for (const listener of oxfordDefinitionsListeners) listener(enabled);
    return enabled;
  }).finally(() => { oxfordDefinitionsRequest = null; });
  return oxfordDefinitionsRequest;
}
export async function setOxfordDefinitionsEnabled(value: boolean): Promise<void> {
  await writeBoolean(OXFORD_DEFINITIONS_KEY, value);
  cachedOxfordDefinitionsEnabled = value;
  for (const listener of oxfordDefinitionsListeners) listener(value);
}
export const getCachedOxfordDefinitionsEnabled = () => cachedOxfordDefinitionsEnabled;
export function subscribeOxfordDefinitionsEnabled(listener: (enabled: boolean) => void) {
  oxfordDefinitionsListeners.add(listener);
  return () => { oxfordDefinitionsListeners.delete(listener); };
}
