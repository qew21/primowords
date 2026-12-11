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

test('Web can include notes without changing the account preference', async () => {
  const request = await previewInstance('web-memory-notes');
  await request('/api/study/preferences', { memoryNotesEnabled: false });
  const { snapshot: before } = await request(offlineRoute);
  const card = before.identities[0];
  await request(`/api/cards/${card.studyCardId}/memory-notes`, { content: 'private note' });
  const { snapshot, identitiesUnchanged } = await request(`${offlineRoute}?memoryNotes=on&${cursorQuery(before)}`);
  assert.equal(identitiesUnchanged, false);
  assert.equal(snapshot.preferences.memoryNotesEnabled, true);
  assert.equal(snapshot.identities.find(identity => identity.studyCardId === card.studyCardId).myComment.content, 'private note');
  const { snapshot: disabled } = await request(`${offlineRoute}?memoryNotes=off&${cursorQuery(snapshot)}`);
  assert.equal(disabled.preferences.memoryNotesEnabled, false);
  assert.equal(disabled.identities.some(identity => identity.myComment), false);
  assert.equal((await request('/api/study/preferences')).memoryNotesEnabled, false);
});
