import { publicClientConfig } from './public-client-config';

const CONTENT_BASE_URL = publicClientConfig.localMode
  ? ''
  : publicClientConfig.contentOrigin.replace(/\/+$/, '');

if (CONTENT_BASE_URL) {
  let parsed: URL;
  try { parsed = new URL(CONTENT_BASE_URL); }
  catch (error) { throw new Error('EXPO_PUBLIC_CONTENT_BASE_URL 必须是静态内容站点的 http(s) origin。', { cause: error }); }
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.pathname !== '/' || parsed.search || parsed.hash || parsed.username || parsed.password) {
    throw new Error('EXPO_PUBLIC_CONTENT_BASE_URL 必须是静态内容站点的 http(s) origin，不能包含路径或凭据。');
  }
}

export function webContentUrl(revision: string, relativePath: string) {
  const normalizedRevision = revision.trim();
  const normalizedPath = relativePath.replace(/^\/+/, '');
  if (!/^[a-f0-9]{20}$/.test(normalizedRevision)) throw new Error('Web 内容版本无效。');
  if (!normalizedPath || normalizedPath.split('/').some((part) => !part || part === '.' || part === '..')) {
    throw new Error('静态内容路径无效。');
  }
  if (publicClientConfig.localMode) return `/local-content/edge-search-data/${normalizedRevision}/${normalizedPath}`;
  return `${CONTENT_BASE_URL}/edge-search-data/${normalizedRevision}/${normalizedPath}`;
}
