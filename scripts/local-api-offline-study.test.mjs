import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import test from 'node:test';

const offlineRoute = '/api/mobile/study/offline-bootstrap-lite';
async function previewInstance(instance) {
  const { configureLocalStudyLevels, handleLocalApi } = await import(`./local-api.mjs?test-instance=${instance}`);
  configureLocalStudyLevels({ junior: ['abandon', 'ability', 'abstract'] });
  return async (path, body) => {
    const request = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
    Object.assign(request, { method: body ? 'POST' : 'GET', headers: {} });
    let status;
    let data;
    const response = {
      writeHead(value) { status = value; },
      end(value) { data = JSON.parse(value); },
    };
    await handleLocalApi(request, response, new URL(path, 'http://preview.invalid'));
    assert.equal(status, 200);
    return data;
  };
}

function cursorQuery(snapshot) {
  return new URLSearchParams({
    progressScope: snapshot.progressScope,
    progressCursor: snapshot.progressCursor,
    fullProgressAt: snapshot.fullProgressAt,
    identityKey: snapshot.identityKey,
    phraseProgress: 'true',
  });
}

test('preview cursors are incremental only for the server instance that issued them', async () => {
  const first = await previewInstance('before-restart');
  const { snapshot } = await first(offlineRoute);
  const { progressDelta } = await first(`${offlineRoute}?${cursorQuery(snapshot)}`);
  assert.equal(progressDelta, true);

  const restarted = await previewInstance('after-restart');
  const fresh = await restarted(`${offlineRoute}?${cursorQuery(snapshot)}`);
  assert.equal(fresh.progressDelta, false);
  assert.equal(fresh.identitiesUnchanged, false);
  assert.notEqual(fresh.snapshot.progressScope, snapshot.progressScope);
  assert.equal(fresh.snapshot.identities.length, snapshot.identities.length);
});

test('direct and batched legacy cloze requests leave review statistics unchanged', async () => {
  const request = await previewInstance('practice-stats');
  const before = await request('/api/stats?period=1');
  const attempt = { kind: 'cloze', eventId: 'old-cloze' };
  assert.equal((await request('/api/study/cloze', attempt)).reason, 'unchanged');
  assert.equal((await request('/api/study/review', attempt)).reason, 'unchanged');
  assert.equal((await request('/api/study/review', { events: [attempt] })).results[0].data.reason, 'unchanged');
  assert.deepEqual(await request('/api/stats?period=1'), before);
});
