import AsyncStorage from '@react-native-async-storage/async-storage';

const RETRY_DELAYS_MS = [150, 400] as const;

async function withAsyncStorageRetries<T>(operation: () => Promise<T>, label: string): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;
      if (attempt === RETRY_DELAYS_MS.length) break;
      const delayMs = RETRY_DELAYS_MS[attempt] ?? RETRY_DELAYS_MS[RETRY_DELAYS_MS.length - 1];
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }

  const detail = lastError instanceof Error ? ` ${lastError.message}` : '';
  throw new Error(`${label}失败，系统已自动重试2次；原有记录会保留。${detail}`);
}

export function getAsyncStorageItemWithRetries(key: string, label: string): Promise<string | null> {
  return withAsyncStorageRetries(() => AsyncStorage.getItem(key), label);
}

export function setAsyncStorageItemWithRetries(key: string, value: string, label: string): Promise<void> {
  return withAsyncStorageRetries(() => AsyncStorage.setItem(key, value), label);
}
