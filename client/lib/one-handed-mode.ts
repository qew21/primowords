import AsyncStorage from '@react-native-async-storage/async-storage';

// Device-only interaction preference. Consumers can extend reachability behavior beyond the sentence panel.
const ONE_HANDED_KEY = 'interaction:oneHandedMode:v1';

export async function readOneHandedMode(): Promise<boolean> {
  const value = await AsyncStorage.getItem(ONE_HANDED_KEY);
  if (value === null || value === '0') return false;
  if (value === '1') return true;
  throw new Error('单手模式设置无效，请重新选择模式并保存');
}

export function saveOneHandedMode(enabled: boolean): Promise<void> {
  return AsyncStorage.setItem(ONE_HANDED_KEY, enabled ? '1' : '0');
}
