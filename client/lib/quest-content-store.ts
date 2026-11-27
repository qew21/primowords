// TypeScript resolves this neutral module while Metro selects the matching
// .native.ts or .web.ts implementation at bundle time.
import type { GameContentSearchOptions, GameContentSearchResponse } from './game-content-search-results.types';

export type { LocalGenshinTerm } from './quest-content-store.types';
export * from './quest-content-store.web';
export declare function searchLocalGameCatalogs(
  options: GameContentSearchOptions,
): Promise<Pick<GameContentSearchResponse, 'quests' | 'settings' | 'facetCounts'>>;
