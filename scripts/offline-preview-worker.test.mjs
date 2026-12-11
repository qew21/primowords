import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const worker = readFileSync(new URL('./offline-preview-worker.js', import.meta.url), 'utf8');
const origin = 'http://127.0.0.1:4173';
const precachedFont = '/assets/node_modules/%40expo/vector-icons/Ionicons.ttf';

test('offline icon fonts use the same cache entry with a literal or encoded @', async () => {
  let onFetch;
  const cachedFont = new Response('font bytes');
  runInNewContext(worker, {
    offlinePreview: { revision: 'test', urls: [precachedFont] },
    self: {
      location: { origin },
      addEventListener(event, callback) {
        if (event === 'fetch') onFetch = callback;
      },
    },
    URL,
    caches: { async open() {
      return { async match(path) {
        assert.equal(path, precachedFont);
        return cachedFont;
      } };
    } },
    fetch() { throw new Error('Icon fonts should load from the offline cache'); },
  });

  for (const path of [precachedFont, precachedFont.replace('%40', '@')]) {
    let response;
    onFetch({
      request: new Request(origin + path),
      respondWith(result) { response = result; },
    });
    assert.equal(await response, cachedFont);
  }
});
