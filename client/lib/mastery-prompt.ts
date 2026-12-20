import AsyncStorage from '@react-native-async-storage/async-storage';

const key = (userId: string) => `study:masteryExplained:v1:${encodeURIComponent(userId)}`;

export async function hasSeenMasteryPrompt(userId: string) {
  const value = await AsyncStorage.getItem(key(userId));
  if (value === null) return false;
  if (value !== '1') throw new Error('掌握提示设置无效，请重新确认。');
  return true;
}

export function rememberMasteryPrompt(userId: string) {
  return AsyncStorage.setItem(key(userId), '1');
}
