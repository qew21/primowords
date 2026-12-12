import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import test from 'node:test';
import { handleRadeonPreview, isLoopbackHost, RADEON_PREVIEW_PATH } from './radeon-preview.mjs';

const host = '127.0.0.1';
const port = 4173;
const headers = {
  host: '127.0.0.1:4173', origin: 'http://127.0.0.1:4173',
  authorization: 'Bearer test-token', 'content-type': 'application/json', cookie: 'private=1',
};
const chat = {
  model: 'DeepSeek-V4.1-Flash', messages: [{ role: 'user', content: 'Hi' }],
  max_tokens: 2048, stream: false, chat_template_kwargs: { thinking: false },
};
const success = { choices: [{ message: { content: 'Hello' } }] };

function simulate(fetchImpl, options = {}) {
  const request = Object.assign(Readable.from([Buffer.from(options.body ?? JSON.stringify(chat))]), {
    method: 'POST', url: RADEON_PREVIEW_PATH, headers,
    socket: { localAddress: host, remoteAddress: host }, ...options.request,
  });
  const response = Object.assign(new EventEmitter(), {
    writeHead(status, values) { this.status = status; this.headers = values; },
    end(data) { this.data = data; },
  });
  const done = handleRadeonPreview(request, response, { host: options.host ?? host, port, fetchImpl });
  return { done, response };
}

test('loopback HTTP relay forwards only chat JSON and the per-request bearer to Radeon', async t => {
  const calls = [];
  const fetchImpl = async (...args) => { calls.push(args); return Response.json(success); };
  const server = createServer((req, res) => handleRadeonPreview(req, res, { host, port: server.address().port, fetchImpl }));
  server.listen(0, host);
  await once(server, 'listening');
  t.after(() => server.close());
  const origin = 'http://127.0.0.1:' + server.address().port;
  const send = body => fetch(origin + RADEON_PREVIEW_PATH, {
    method: 'POST', headers: { ...headers, host: new URL(origin).host, origin }, body: JSON.stringify(body),
  });
  for (const body of [
    { ...chat, response_format: { type: 'json_object' } },
    { ...chat, tools: [{ type: 'function', function: { name: 'search_dialogue' } }], tool_choice: 'auto' },
  ]) {
    const result = await send(body);
    assert.equal(result.status, 200);
    assert.equal(result.headers.get('cache-control'), 'no-store');
    assert.equal(result.headers.has('access-control-allow-origin'), false);
    assert.deepEqual(await result.json(), success);
    const [url, init] = calls.at(-1);
    assert.equal(url, 'https://developer.amd.com.cn/radeon/api/v1/chat/completions');
    assert.equal(init.redirect, 'error');
    assert.equal(init.method, 'POST');
    assert.deepEqual(init.headers, { Authorization: headers.authorization, 'Content-Type': 'application/json' });
    assert.deepEqual(JSON.parse(init.body), body);
  }
  assert.equal((await send({ ...chat, messages: ['x'.repeat(1024 * 1024)] })).status, 413);
  assert.equal(calls.length, 2);
});

test('rejects non-local, cross-origin, unauthenticated and malformed requests before calling upstream', async () => {
  for (const name of [host, 'localhost', '::1']) assert.equal(isLoopbackHost(name), true);
  let calls = 0;
  for (const [status, options] of [
    [403, { host: '0.0.0.0' }],
    [403, { request: { headers: { ...headers, host: 'localhost:4173' } } }],
    [403, { request: { headers: { ...headers, host: 'localhost:4174', origin: 'http://localhost:4174' } } }],
    [403, { request: { socket: { localAddress: host, remoteAddress: '10.0.0.1' } } }],
    [403, { request: { socket: { localAddress: '10.0.0.1', remoteAddress: host } } }],
    [403, { request: { headers: { ...headers, origin: 'http://127.0.0.1:4174' } } }],
    [403, { request: { headers: { ...headers, host: 'example.org:4173' } } }],
    [403, { request: { url: RADEON_PREVIEW_PATH + '?url=https://example.org' } }],
    [405, { request: { method: 'GET' } }],
    [401, { request: { headers: { ...headers, authorization: 'Bearer ' } } }],
    [415, { request: { headers: { ...headers, 'content-type': 'text/plain' } } }],
    [400, { body: '{' }],
    [400, { body: JSON.stringify({ ...chat, stream: true }) }],
    [400, { body: JSON.stringify({ ...chat, url: 'https://example.org' }) }],
  ]) {
    const { response, done } = simulate(() => { calls++; }, options);
    await done;
    assert.equal(response.status, status);
  }
  assert.equal(calls, 0);
});

test('preserves provider error status without disclosing private details', async () => {
  for (const [status, fetchImpl] of [
    [429, async () => new Response('test-token', { status: 429 })],
    [502, async () => { throw new Error('test-token'); }],
    [502, async () => new Response('test-token')],
  ]) {
    const { response, done } = simulate(fetchImpl);
    await done;
    assert.equal(response.status, status);
    assert.equal(response.headers['Cache-Control'], 'no-store');
    assert.doesNotMatch(response.data, /test-token/);
  }
});

test('closing the browser connection cancels the active Radeon request', async () => {
  let aborted = false;
  const { response, done } = simulate(async (_url, { signal }) => {
    response.destroyed = true;
    response.emit('close');
    aborted = signal.aborted;
    signal.throwIfAborted();
    return Response.json(success);
  });
  await done;
  assert.equal(aborted, true);
  assert.equal(response.status, undefined);
});
