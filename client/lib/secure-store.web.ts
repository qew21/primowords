// Web polyfill for SecureStore
// expo-secure-store doesn't work on web, so we use localStorage
import { publicClientConfig } from './public-client-config';

const isWeb = typeof window !== 'undefined';

function storageKey(key: string) {
  if (!publicClientConfig.localMode) return key;
  return key === 'authToken' || key === 'authUser' ? `local:${key}` : key;
}

export function getWebAuthTokenStorageKey() {
  return storageKey('authToken');
}

export function hasStoredWebAuthToken(): boolean {
  if (!isWeb) return false;
  try {
    return Boolean(localStorage.getItem(getWebAuthTokenStorageKey()));
  } catch {
    return false;
  }
}

export const SecureStore = {
  async getItemAsync(key: string): Promise<string | null> {
    if (isWeb) {
      return Promise.resolve(localStorage.getItem(storageKey(key)));
    }
    // On native, this will be overridden by the actual expo-secure-store
    return Promise.resolve(null);
  },

  async setItemAsync(key: string, value: string): Promise<void> {
    if (isWeb) {
      localStorage.setItem(storageKey(key), value);
      return Promise.resolve();
    }
    // On native, this will be overridden by the actual expo-secure-store
    return Promise.resolve();
  },

  async deleteItemAsync(key: string): Promise<void> {
    if (isWeb) {
      localStorage.removeItem(storageKey(key));
      return Promise.resolve();
    }
    // On native, this will be overridden by the actual expo-secure-store
    return Promise.resolve();
  },
};
