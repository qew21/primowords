import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import test from 'node:test';

const offlineRoute = '/api/mobile/study/offline-bootstrap-lite';
async function previewInstance(instance, levels = { junior: ['abandon', 'ability', 'abstract'] }) {
  const { configureLocalStudyLevels, handleLocalApi } = await import(`./local-api.mjs?test-instance=${instance}`);
  configureLocalStudyLevels(levels);
  return async (path, body, expectedStatus = 200) => {
    const request = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
    Object.assign(request, { method: body ? 'POST' : 'GET', headers: {} });
    let status;
    let data;
    const response = {
      writeHead(value) { status = value; },
      end(value) { data = JSON.parse(value); },
    };
    await handleLocalApi(request, response, new URL(path, 'http://preview.invalid'));
    assert.equal(status, expectedStatus);
    return data;
  };
}

for (const studyLevels of [
  ['cet', 'cet6'],
  ['genshin_phrase_one'],
  ['genshin_phrase_two'],
  ['genshin_phrase_one', 'genshin_phrase_two'],
  ['cet6', 'genshin_phrase_two'],
]) {
  test(`English first login preserves ${studyLevels.join(' + ')} without extra words`, async () => {
    const request = await previewInstance(studyLevels.join('-'), {
      cet: ['abandon'], cet6: ['ability'], toefl: ['abstract'],
    });
    const route = '/api/study/preferences';
    assert.equal((await request(route)).hasStudyPreferences, false);
    const wordLevels = studyLevels.filter(level => !level.startsWith('genshin_phrase_'));
    const phraseLevels = studyLevels.filter(level => level.startsWith('genshin_phrase_'));
    const saved = await request(route, { locale: 'en', wordStudyEnabled: true, studyLevels });
    assert.equal(saved.success, true);
    const loaded = await request(route);
    const { snapshot } = await request(offlineRoute);
    for (const result of [saved, loaded, snapshot.preferences]) {
      assert.equal(result.hasStudyPreferences, true);
      assert.equal(result.wordStudyEnabled, true);
      assert.equal(result.locale, 'en');
      assert.deepEqual(result.studyLevels, studyLevels);
    }
    for (const result of [saved, loaded]) {
      assert.deepEqual(result.wordLevels, wordLevels);
      assert.equal(result.wordLevel, wordLevels.at(-1) ?? 'toefl_ielts');
    }
    const today = await request('/api/mobile/study/today-lite');
    assert.deepEqual(today.cards.map(card => card.front), wordLevels.map(level => level === 'cet' ? 'abandon' : 'ability'));
    for (const result of [today, snapshot]) {
      assert.deepEqual(result.phraseStudy?.selectedLevels, phraseLevels.length ? phraseLevels : undefined);
    }
  });
}

test('preview onboarding distinguishes untouched defaults from saved preferences', async () => {
  const request = await previewInstance('first-login');
  const route = '/api/study/preferences';
  const initial = await request(route);
  assert.equal(initial.hasStudyPreferences, false);
  assert.equal(initial.wordStudyEnabled, true);
  assert.equal(initial.locale, 'zh');
  assert.equal((await request(offlineRoute)).snapshot.preferences.hasStudyPreferences, false);
  for (const bad of [{ wordStudyEnabled: 'false' }, { locale: 'fr' }, { studyLevels: [] }, { studyLevels: ['missing'] }]) {
    await request(route, bad, 400);
    assert.deepEqual(await request(route), initial);
  }
  const disabled = await request(route, { wordStudyEnabled: false });
  assert.equal(disabled.hasStudyPreferences, true);
  assert.deepEqual(disabled.studyLevels, ['cet', 'cet6']);
  await request(route, { locale: 'en' });
  const { snapshot } = await request(offlineRoute);
  assert.equal(snapshot.preferences.wordStudyEnabled, false);
  assert.equal(snapshot.preferences.hasStudyPreferences, true);
  assert.equal(snapshot.preferences.locale, 'en');
  await request(route, { wordStudyEnabled: true, studyLevels: ['senior', 'junior'] });
  await request(route, { wordStudyEnabled: false });
  await request(route, { wordStudyEnabled: true });
  const restored = await request(route);
  assert.equal(restored.wordStudyEnabled, true);
  assert.deepEqual(restored.studyLevels, ['junior', 'senior']);
  assert.equal(restored.locale, 'en');
  assert.equal((await request('/api/mobile/study/today-lite')).cards.length, 3);
});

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

for (const kind of ['word', 'phrase']) {
  test('preview can list and relearn a mastered ' + kind + ' without replaying a stale rating', async () => {
    const request = await previewInstance('mastery-' + kind);
    const { snapshot } = await request(offlineRoute);
    const card = snapshot.identities[0];
    const phraseId = 'phrase-' + 'a'.repeat(32);
    const identity = kind === 'word' ? { word: card.word } : { phraseId };
    const progress = { reviewCount: 4, easeFactor: 2.5, intervalDays: 5, mastered: true,
      lastReview: Date.now(), nextReview: Date.now() + 1000, schedulerVersion: 'fsrs', difficulty: 'easy' };
    const event = { eventId: 'first', userId: 'local-user', deckId: 'local-deck', dateKey: snapshot.dateKey, isNew: true,
      ...(kind === 'word' ? { ...card, ...progress } : { kind, phraseId, localPhraseProgress: { ...progress, phraseId } }) };
    const route = '/api/study/completed';
    const list = async () => (await request(route + '?kind=' + kind)).entries;
    const rate = async eventId => {
      const { results } = await request('/api/study/review', { events: [{ ...event, eventId }] });
      assert.equal(results[0].status, 200);
    };
    await rate('first');
    const date = new Date(progress.lastReview).toISOString();
    assert.deepEqual(await list(), [{ ...identity, reviewCount: 4, lastReview: date, mastered: true, nextReview: null, updatedAt: date }]);
    assert.deepEqual(await request(route, { kind, ...identity }), { success: true, resetCount: 1 });
    await rate('stale');
    assert.deepEqual(await list(), []);
    assert.deepEqual(await request(route, { kind, ...identity }), { success: true, resetCount: 0 });
    const after = await request(offlineRoute);
    const record = kind === 'word' ? after.progress[card.cardId] : after.snapshot.phraseStudy.progress[0];
    assert.equal(record.reviewCount, 0);
    assert.ok(record.lastReview > progress.lastReview);
    assert.equal(record.mastered, false);
    if (kind === 'word') {
      const today = await request('/api/mobile/study/today-lite?dateKey=' + snapshot.dateKey);
      assert.ok(!today.cards.some(item => item.id === card.cardId));
    }
  });
}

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
