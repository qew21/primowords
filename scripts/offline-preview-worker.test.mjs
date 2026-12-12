import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const worker = readFileSync(new URL('./offline-preview-worker.js', import.meta.url), 'utf8');
const origin = 'http://127.0.0.1:4173';
const precachedFont = '/assets/node_modules/%40expo/vector-icons/Ionicons.ttf';
const story = '/local-study-audio/storybooks-0004/01.mp3';
const word = '/local-study-audio/v1/word.mp3';
const bytes = Uint8Array.of(0xff, 0xfb, 0, 0x80, 4, 5);
const audio = () => new Response(bytes, {
  headers: { 'Content-Type': 'audio/mpeg', 'Content-Length': String(bytes.length) },
});

function preview(urls, match, fetch = () => { throw new Error('offline'); }) {
  let onFetch;
  runInNewContext(worker, {
    offlinePreview: { revision: 'test', urls },
    self: {
      location: { origin },
      addEventListener(event, callback) {
        if (event === 'fetch') onFetch = callback;
      },
    },
    URL, Headers, Response, fetch,
    caches: { async open() { return { match }; } },
  });
  return (path, range, options = {}) => {
    let response;
    onFetch({
      request: new Request(new URL(path, origin), { headers: range ? { range } : {}, ...options }),
      respondWith(result) { response = result; },
    });
    return response;
  };
}

test('offline icon fonts use the same cache entry with a literal or encoded @', async () => {
  const cachedFont = new Response('font bytes');
  const request = preview([precachedFont], path => {
    assert.equal(path, precachedFont);
    return cachedFont;
  });
  for (const path of [precachedFont, precachedFont.replace('%40', '@')]) {
    assert.equal(await request(path), cachedFont);
  }
});

test('offline story and word audio support byte probes, seeking, suffixes and clamped ends', async () => {
  const request = preview([story, word], audio);
  for (const [path, range, start, end] of [
    [story, 'bytes=0-1', 0, 1], [story, 'bytes=0-', 0, 5], [story, 'bytes=2-', 2, 5],
    [story, 'bytes=3-99', 3, 5], [story, 'bytes=-2', 4, 5], [word, 'bytes=-99', 0, 5],
  ]) {
    const response = await request(path, range);
    assert.equal(response.status, 206);
    assert.equal(response.headers.get('content-type'), 'audio/mpeg');
    assert.equal(response.headers.get('accept-ranges'), 'bytes');
    assert.equal(response.headers.get('content-range'), `bytes ${start}-${end}/6`);
    assert.equal(response.headers.get('content-length'), String(end - start + 1));
    assert.deepEqual(new Uint8Array(await response.arrayBuffer()), bytes.slice(start, end + 1));
  }
});

test('malformed, unsatisfiable and multiple ranges return 416 with the file size', async () => {
  const request = preview([story], audio);
  for (const range of ['bytes=6-', 'bytes=3-2', 'bytes=-0', 'bytes=-', 'bytes=0-1,3-4', 'bytes=x-2', 'items=0-1']) {
    const response = await request(story, range);
    assert.equal(response.status, 416, range);
    assert.equal(response.headers.get('content-range'), 'bytes */6');
    assert.equal(await response.text(), '');
  }
});

test('missing and truncated audio produce visible errors, with online recovery for cache misses', async () => {
  const range = 'bytes=0-1';
  const missing = preview([story], () => undefined);
  assert.equal((await missing(story, range)).status, 503);
  const truncated = preview([story], () => new Response(bytes, { headers: { 'Content-Length': '10' } }));
  assert.equal((await truncated(story, range)).status, 503);
  const online = preview([story], () => undefined, audio);
  assert.equal((await online(story, range)).status, 206);
  const notFound = preview([story], () => undefined, () => new Response(null, { status: 404 }));
  assert.equal((await notFound(story, range)).status, 404);
});

test('other ranges stay on the network and full audio requests still return 200', async () => {
  const others = [precachedFont, '/assets/music.mp3', '/local-study-audio/art.png', '/api/audio.mp3'];
  const request = preview([story, ...others], audio);
  for (const path of [...others, '/local-study-audio/missing.mp3', 'https://example.org' + story]) {
    assert.equal(request(path, 'bytes=0-'), undefined);
  }
  assert.equal(request(story, 'bytes=0-', { method: 'HEAD' }), undefined);
  assert.equal((await request(story)).status, 200);
  const conditional = await request(story, null, { headers: { Range: 'bytes=0-1', 'If-Range': '"unknown"' } });
  assert.equal(conditional.status, 200);
});
