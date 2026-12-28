import { useEffect, useSyncExternalStore } from 'react';
import { favoriteState, hydrateFavorites } from '../lib/favorite-sync';
import { actionFailure } from '../lib/action-message';

export function useFavorites(enabled = true) {
  useEffect(() => {
    if (!enabled) return;
    void hydrateFavorites().catch(error => favoriteState.setSyncError(actionFailure(error, '暂时无法读取收藏，请稍后重试。')));
  }, [enabled]);
  return useSyncExternalStore(favoriteState.subscribe, favoriteState.getSnapshot, favoriteState.getSnapshot);
}
