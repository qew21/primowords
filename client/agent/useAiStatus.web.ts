import { useSyncExternalStore } from 'react';
import { getReadingProgressSnapshot, subscribeReadingProgress } from '../lib/reading-progress';
import { useCallback, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { BROWSER_AI_CHANGE_EVENT, readBrowserAiEnabled } from './browser-ai-credential';

export function useAiStatus(available: boolean) {
  const account = useSyncExternalStore(subscribeReadingProgress, getReadingProgressSnapshot).account;
  const [status, setStatus] = useState<'loading' | 'enabled' | 'disabled' | 'error'>('loading');
  useFocusEffect(useCallback(() => {
    if (!available || !account) return;
    let revision = 0;
    const refresh = () => {
      const request = ++revision;
      void readBrowserAiEnabled().then(enabled => {
        if (request === revision) setStatus(enabled ? 'enabled' : 'disabled');
      }).catch(error => {
        if (request !== revision) return;
        console.warn('[ai] Unable to read local settings', error);
        setStatus('error');
      });
    };
    refresh();
    globalThis.addEventListener?.(BROWSER_AI_CHANGE_EVENT, refresh);
    globalThis.addEventListener?.('focus', refresh);
    return () => {
      revision++;
      globalThis.removeEventListener?.(BROWSER_AI_CHANGE_EVENT, refresh);
      globalThis.removeEventListener?.('focus', refresh);
    };
  }, [available, account]));
  return available && account ? status : 'disabled';
}
