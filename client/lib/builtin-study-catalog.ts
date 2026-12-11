import type { OfflineStudyIdentity } from '../../shared/offline-study';
import type { WordLevel } from '../../shared/preferences';

export type BuiltinStudyCatalog = {
  get(word: string): OfflineStudyIdentity | undefined;
  level(word: string): WordLevel | undefined;
  candidates(levels: readonly WordLevel[]): OfflineStudyIdentity[];
};

// The independent preview has its own local decks. Product builds provide
// the adapter for their bundled content.
export const hasBuiltinStudyCatalog = false;
export function builtinStudyCatalog(): BuiltinStudyCatalog {
  throw new Error('This host has no bundled study catalog.');
}
