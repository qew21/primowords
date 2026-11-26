import { useEffect, useSyncExternalStore } from 'react';
import { favoriteState, hydrateFavorites } from '../lib/favorite-sync';

export function useFavorites() {
  useEffect(() => {
    void hydrateFavorites().catch(error => favoriteState.setSyncError(error instanceof Error ? error.message : '收藏缓存读取失败，原记录已保留。'));
  }, []);
  return useSyncExternalStore(favoriteState.subscribe, favoriteState.getSnapshot, favoriteState.getSnapshot);
}
