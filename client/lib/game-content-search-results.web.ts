import { searchBrowserContent } from './browser-content-search.web';
import type { GameContentSearchOptions, GameContentSearchResponse } from './game-content-search-results.types';

export async function searchGameContent({ query, page, pageSize, filters = [], audioOnly = false }: GameContentSearchOptions): Promise<GameContentSearchResponse> {
  const result = await searchBrowserContent('all', { query, page, pageSize, filters, audioOnly });
  if (!result.facetCounts || typeof result.facetCounts !== 'object' || Array.isArray(result.facetCounts)) {
    throw new Error('本地搜索组件版本不匹配，请刷新页面。若仍失败，请重新部署完整的 Web 内容包。');
  }
  return result;
}
