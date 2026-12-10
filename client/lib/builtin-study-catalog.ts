import type { OfflineStudyIdentity } from '../../shared/offline-study';

// The standalone preview serves its own local decks. Product hosts with a
// versioned built-in catalog supply this adapter when staging the client.
export const hasBuiltinStudyCatalog = false;
export function builtinStudyCatalog(): ReadonlyMap<string, OfflineStudyIdentity> {
  throw new Error('This host has no bundled study catalog.');
}
