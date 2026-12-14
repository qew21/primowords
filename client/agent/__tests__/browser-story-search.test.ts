import { browserStoryAgent } from '../browser-agent';
import { searchBrowserContent } from '../../lib/browser-content-search.web';

jest.mock('../../lib/browser-content-search.web', () => ({ searchBrowserContent: jest.fn() }));
jest.mock('../../lib/quest-content-store.web', () => ({}));
jest.mock('../browser-debug-dialogue-ai.web', () => ({}));
jest.mock('../browser-story-model-cache.web', () => ({}));

const search = searchBrowserContent as jest.Mock;
const options = { keyword: '七柱', versions: ['3.0', '2.0', '1.0'], recent: false, offset: 0, limit: 2 };

afterEach(() => {
  search.mockReset();
  jest.restoreAllMocks();
});

test.each([true, false])('one scoped worker message per candidate page (recent=%s)', async recent => {
  const versions = Array.from({ length: 51 }, (_, i) => String(51 - i));
  const order = recent ? versions : [...versions].reverse();
  const page = { hits: [{ questId: 42, titleMatch: true, version: '1' }], totalHits: 33 };
  search.mockResolvedValue({ storyCandidates: page });
  await expect(browserStoryAgent.searchCandidates({ ...options, versions, recent, offset: 32, limit: 32 })).resolves.toEqual(page);
  expect(search).toHaveBeenCalledTimes(1);
  expect(search).toHaveBeenCalledWith('quests', {
    query: '七柱', version: order[0], page: 1, pageSize: 64, storyCandidates: { versions: order, offset: 32, limit: 32 },
  });
  expect(versions[0]).toBe('51');
});

test('immutable legacy workers reuse the first scoped response and preserve paging and title matches', async () => {
  const report = jest.spyOn(console, 'info').mockImplementation(() => {});
  search.mockImplementation(async (_scope, { version }) => ({
    pagination: { total: 1 },
    quests: [{ id: Number(version), version, searchMatch: { field: version === '3.0' ? 'title' : 'dialogue' } }],
  }));
  await expect(browserStoryAgent.searchCandidates({ ...options, offset: 1 })).resolves.toEqual({ totalHits: 3, hits: [
    { questId: 2, version: '2.0', titleMatch: false }, { questId: 3, version: '3.0', titleMatch: true },
  ] });
  expect(search.mock.calls.map(([, payload]) => payload.version)).toEqual(['1.0', '2.0', '3.0']);
  expect(report).toHaveBeenCalledTimes(1);
});

test('worker failure, missing pages and out-of-scope responses never trigger another lookup', async () => {
  search.mockRejectedValueOnce(new Error('broken index'))
    .mockResolvedValueOnce({ storyCandidates: { hits: [{ version: '4.0' }] } })
    .mockResolvedValueOnce({ pagination: { total: 1 }, quests: [] });
  await expect(browserStoryAgent.searchCandidates(options)).rejects.toThrow('broken index');
  await expect(browserStoryAgent.searchCandidates(options)).rejects.toThrow('范围');
  await expect(browserStoryAgent.searchCandidates(options)).rejects.toThrow('分页');
  expect(search).toHaveBeenCalledTimes(3);
});
