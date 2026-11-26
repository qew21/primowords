import { WEB_CONTENT_REVISION } from './content-revision.js';
import { projectQuestSearchDetail } from './quest-search-detail.js';

let manifestPromise;

async function fetchAsset(relativeUrl) {
  const response = await fetch(new URL(relativeUrl, import.meta.url), { cache: 'force-cache' });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response;
}

async function readAsset(relativePath) {
  try {
    if (relativePath === 'manifest.json') {
      const manifest = await (await fetchAsset(relativePath)).json();
      if (manifest?.schemaVersion !== 1 || manifest.revision !== WEB_CONTENT_REVISION) {
        throw new Error('搜索索引与 Web 程序版本不一致');
      }
      return manifest;
    }
    if (/^(search-index|settings-search-index|voice-search-index)\/\d{4}\.json$/.test(relativePath)) {
      const response = await fetchAsset(`${relativePath}.bin`);
      return await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).json();
    }
    if (relativePath === 'catalog.json' || relativePath === 'audio-presence.json') {
      return await (await fetchAsset(`../${relativePath}`)).json();
    }
    if (/^quests\/\d+\.json$/.test(relativePath)) {
      return projectQuestSearchDetail(await (await fetchAsset(`../${relativePath}`)).json());
    }
    throw new Error('搜索资源路径无效');
  } catch (error) {
    throw new Error(`无法读取本地搜索资源 ${relativePath}（${error.message}）。请检查网络后重试，若持续失败，请刷新页面并检查部署的内容版本。`);
  }
}

export function readJsonAsset(_request, relativePath) {
  if (relativePath !== 'manifest.json') return readAsset(relativePath);
  if (!manifestPromise) {
    manifestPromise = readAsset(relativePath).catch((error) => {
      manifestPromise = null;
      throw error;
    });
  }
  return manifestPromise;
}
