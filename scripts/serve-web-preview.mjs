import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleRadeonPreview, isLoopbackHost, RADEON_PREVIEW_PATH } from './radeon-preview.mjs';
import { configureLocalStudyLevels, handleLocalApi } from './local-api.mjs';
import { getWebEnvironment, loadWebEnvironment } from './web-environment.mjs';
import { verifyExportedReadingQuestions } from '../web/prepare-reading-questions.mjs';

const workspaceRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const webRoot = path.join(workspaceRoot, 'web');
const outputRoot = path.join(webRoot, 'dist');
const indexPath = path.join(outputRoot, 'index.html');
const MINIMUM_PRE14_QUEST_COUNT = 445;
const offlineWorkerPath = '/offline-preview-worker.js';
const host = process.env.WEB_PREVIEW_HOST?.trim() || '127.0.0.1';
const port = Number(process.env.WEB_PREVIEW_PORT?.trim() || 4173);
const contentTypes = new Map([
  ['.css', 'text/css; charset=utf-8'],
  ['.html', 'text/html; charset=utf-8'],
  ['.ico', 'image/x-icon'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.map', 'application/json; charset=utf-8'],
  ['.mp3', 'audio/mpeg'],
  ['.png', 'image/png'],
  ['.svg', 'image/svg+xml'],
  ['.ttf', 'font/ttf'],
  ['.wasm', 'application/wasm'],
  ['.woff', 'font/woff'],
  ['.woff2', 'font/woff2'],
]);

function isAtOrBefore14(version) {
  if (version === '≤1.4.0') return true;
  const match = /^(\d+)\.(\d+)\.(\d+)$/u.exec(version);
  if (!match) return false;
  const [major, minor, patch] = match.slice(1).map(Number);
  return major < 1 || (major === 1 && minor < 4)
    || (major === 1 && minor === 4 && patch === 0);
}

await fs.access(indexPath);
await loadWebEnvironment(webRoot);
const webEnvironment = getWebEnvironment();
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('WEB_PREVIEW_PORT must be a valid TCP port.');

let localContentRoot = null;
if (webEnvironment.localMode) {
  localContentRoot = path.join(outputRoot, 'local-content', 'edge-search-data');
  const contentRoot = path.join(localContentRoot, webEnvironment.contentRevision);
  const requiredFiles = [
    path.join(contentRoot, 'study-data', 'word-levels.generated.json'),
    path.join(contentRoot, 'browser-search', 'worker.js'),
  ];
  try {
    await Promise.all(requiredFiles.map((filename) => fs.access(filename)));
    const [manifest, catalog, wordLevels] = await Promise.all([
      fs.readFile(path.join(contentRoot, 'manifest.json'), 'utf8').then(JSON.parse),
      fs.readFile(path.join(contentRoot, 'catalog.json'), 'utf8').then(JSON.parse),
      fs.readFile(requiredFiles[0], 'utf8').then(JSON.parse),
    ]);
    if (manifest.revision !== webEnvironment.contentRevision
      || manifest.latestSnapshot !== catalog.latestSnapshot
      || manifest.questCount !== catalog.quests?.length
      || manifest.questCount < MINIMUM_PRE14_QUEST_COUNT
      || !Array.isArray(catalog.quests) || !catalog.quests.length
      || new Set(catalog.quests.map((quest) => quest.id)).size !== manifest.questCount
      || catalog.quests.some((quest) => !isAtOrBefore14(quest.version))) {
      throw new Error('Local content must contain only a matching task catalog through version 1.4.0.');
    }
    await verifyExportedReadingQuestions(contentRoot, catalog, manifest.revision, process.env.EXPO_PUBLIC_READING_QUESTION_REVISION);
    configureLocalStudyLevels(wordLevels);
  } catch (error) {
    throw new Error(
      `Local content is missing, mismatched, or includes a task newer than 1.4.0: ${contentRoot}. `
      + 'Run npm run export to prepare the checked-in content package.',
      { cause: error },
    );
  }
}

// The shipped static site and network-bound previews have no local relay.
const previewMeta = webEnvironment.localMode && isLoopbackHost(host)
  ? '<meta name="primowords-radeon-preview" content="local">' : '';
const offlineRegistration = `<script>
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('${offlineWorkerPath}').then(registration => {
    const observe = worker => {
      if (!worker) return;
      worker.addEventListener('statechange', () => {
        if (worker.state === 'redundant' && !registration.active) {
          console.error('Offline preview assets could not be prepared. Reopen the preview while online to retry.');
        }
      });
    };
    observe(registration.installing);
    registration.addEventListener('updatefound', () => observe(registration.installing));
  }).catch(error => console.error('Offline preview setup failed:', error));
}
</script>`;

async function offlinePreviewWorker() {
  const worker = await fs.readFile(new URL('./offline-preview-worker.js', import.meta.url), 'utf8');
  const html = await fs.readFile(indexPath);
  const files = await fs.readdir(outputRoot, { recursive: true, withFileTypes: true });
  const urls = ['/', ...files.filter(file => file.isFile()).map(file =>
    path.relative(outputRoot, path.join(file.parentPath, file.name)).split(path.sep)
  ).filter(parts =>
    ['_expo', 'assets', 'local-content', 'local-study-audio', 'favicon.ico'].includes(parts[0]) && !parts.at(-1).endsWith('.map')
  ).map(parts => '/' + parts.map(encodeURIComponent).join('/')).sort()];
  const revision = createHash('sha256').update(worker).update(html).update(previewMeta)
    .update(JSON.stringify([webEnvironment.contentRevision, urls])).digest('hex').slice(0, 20);
  return `const offlinePreview = ${JSON.stringify({ revision, urls })};\n${worker}`;
}

const workerSource = webEnvironment.localMode ? await offlinePreviewWorker() : null;
async function sendFile(response, filename, requestPath) {
  let body = await fs.readFile(filename);
  if (workerSource && filename === indexPath) {
    body = Buffer.from(body.toString('utf8').replace('</head>', previewMeta + '</head>').replace('</body>', `${offlineRegistration}</body>`));
  }
  response.writeHead(200, {
    'Cache-Control': 'no-cache',
    'Content-Length': body.byteLength,
    'Content-Type': contentTypes.get(path.extname(filename).toLowerCase()) ?? 'application/octet-stream',
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(body);
  return requestPath;
}

const server = createServer(async (request, response) => {
  let pathname;
  let requestUrl;
  try {
    requestUrl = new URL(request.url ?? '/', 'http://preview.invalid');
    pathname = decodeURIComponent(requestUrl.pathname);
  } catch {
    response.writeHead(400);
    response.end('Invalid request path');
    return;
  }

  if (pathname === '/api' || pathname.startsWith('/api/')) {
    if (!webEnvironment.localMode) {
      response.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
      response.end(JSON.stringify({ error: '本地预览没有启用本地 API。' }));
      return;
    }
    if (pathname === RADEON_PREVIEW_PATH) {
      await handleRadeonPreview(request, response, { host, port });
      return;
    }
    const handled = await handleLocalApi(request, response, requestUrl);
    if (!handled && !response.headersSent) {
      response.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
      response.end(JSON.stringify({ error: '本地 API 路径不存在。' }));
    }
    console.log(`${request.method} ${pathname} ${response.statusCode} (local API)`);
    return;
  }

  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405, { Allow: 'GET, HEAD' });
    response.end('Method not allowed');
    return;
  }
  if (pathname === offlineWorkerPath && workerSource) {
    response.writeHead(200, {
      'Cache-Control': 'no-store',
      'Content-Type': 'text/javascript; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
    });
    response.end(workerSource);
    return;
  }

  const filename = path.resolve(outputRoot, `.${pathname}`);
  const relative = path.relative(outputRoot, filename);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    response.writeHead(403);
    response.end('Forbidden');
    return;
  }

  try {
    const stat = await fs.stat(filename);
    if (stat.isFile()) {
      const served = await sendFile(response, filename, pathname);
      console.log(`${request.method} ${served} 200`);
      return;
    }
  } catch (error) {
    if (error?.code !== 'ENOENT' && error?.code !== 'ENOTDIR') throw error;
  }

  if (!path.extname(pathname) && !pathname.startsWith('/_expo/')) {
    const served = await sendFile(response, indexPath, `${pathname} → /`);
    console.log(`${request.method} ${served} 200 (SPA fallback)`);
    return;
  }

  response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  response.end('Not found');
  console.log(`${request.method} ${pathname} 404`);
});

server.listen(port, host, () => console.log(`Web preview with local API listening on http://${host}:${port}`));
