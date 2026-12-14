import assert from 'node:assert/strict';
import test from 'node:test';
import { searchQuestCatalog } from '../web/browser-search/quest-search.js';

const quests = [
  { id: 8, version: '3', title: { en: 'Unavailable', zh: '范围外' } },
  { id: 4, version: '2', title: { en: 'The Seven: Pillars', zh: '七柱' } },
  { id: 9, version: '1', title: { en: 'A story', zh: '一段故事' } },
  { id: 1, version: '2', title: { en: 'Another story', zh: '一个故事' } },
];
const dataset = {
  catalog: { quests },
  searchIndex: new Map(quests.map(({ id }) => [id, 'seven pillars\n七柱'])),
  loadDetail() { throw new Error('Ranking candidates must not load dialogue'); },
};
function lookup(query, versions, offset, limit) {
  const payload = { query, version: versions[0], page: 1, pageSize: offset + limit, storyCandidates: { versions, offset, limit } };
  return searchQuestCatalog({ payload, ...dataset });
}

test('agent candidate ranking groups an interleaved catalog by allowed versions before pagination', async () => {
  const result = await lookup('Seven PILLARS', ['1', '2'], 1, 2);
  assert.deepEqual(result.storyCandidates, { totalHits: 3, hits: [
    { questId: 4, version: '2', titleMatch: true },
    { questId: 1, version: '2', titleMatch: false },
  ] });
  assert.deepEqual((await lookup('七柱', ['2', '1'], 0, 2)).storyCandidates, result.storyCandidates);
  assert.deepEqual((await lookup('七柱', ['2'], 2, 2)).storyCandidates, { totalHits: 2, hits: [] });
  assert.deepEqual((await lookup('other', ['1'], 0, 1)).storyCandidates, { totalHits: 0, hits: [] });
});

test('candidate requests never expand a malformed scope into a full catalog search', async () => {
  for (const versions of [[], ['all'], ['1', '1']]) await assert.rejects(lookup('七柱', versions, 0, 2));
  await assert.rejects(lookup('七柱', ['1'], 99, 2));
  await assert.rejects(lookup('', ['1'], 0, 2));
});
