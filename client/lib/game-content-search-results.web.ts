import { searchBrowserContent } from './browser-content-search.web';
import type { GameContentSearchOptions, GameContentSearchResponse } from './game-content-search-results.types';

export async function searchGameContent({ query, page, pageSize }: GameContentSearchOptions): Promise<GameContentSearchResponse> {
  return searchBrowserContent('all', { query, page, pageSize });
}
