import { searchBrowserContent } from './browser-content-search.web';

export async function searchLocalGameVoices(query: string, page = 1, pageSize = 15) {
  return searchBrowserContent('voices', { query, page, pageSize });
}
