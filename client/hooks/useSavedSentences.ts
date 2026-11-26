import { useEffect, useSyncExternalStore } from 'react';
import { hydrateSavedSentences, savedSentenceState } from '../lib/saved-sentence-sync';

export function useSavedSentences() {
  useEffect(() => { void hydrateSavedSentences().catch(() => undefined); }, []);
  return useSyncExternalStore(savedSentenceState.subscribe, savedSentenceState.getSnapshot, savedSentenceState.getSnapshot);
}
