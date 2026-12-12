import { latestStoryVersion, makeStoryScopePreference, pendingStoryScopeUpdate, sortStoryVersionsNewestFirst } from '../story-scope';

test('sorts semantic versions numerically instead of lexicographically', () => {
  expect(sortStoryVersionsNewestFirst(['7.2.0', '7.10.0', '1.4.0'])).toEqual(['7.10.0', '7.2.0', '1.4.0']);
  expect(latestStoryVersion(['7.2.0', '7.10.0'])).toBe('7.10.0');
});

test('prompts once when a newer story version appears and remembers the acknowledgement', () => {
  const selected = makeStoryScopePreference('7.1.0', '7.2.0');
  expect(pendingStoryScopeUpdate(['7.3.0', '7.2.0', '7.1.0'], selected)).toEqual({ through: '7.1.0', latest: '7.3.0' });
  expect(pendingStoryScopeUpdate(['7.3.0', '7.2.0', '7.1.0'], makeStoryScopePreference('7.1.0', '7.3.0'))).toBeNull();
});

test('accepts the single snapshot label used by the local demo', () => {
  expect(latestStoryVersion(['≤1.4.0'])).toBe('≤1.4.0');
  expect(pendingStoryScopeUpdate(['≤1.4.0'], makeStoryScopePreference('≤1.4.0', '≤1.4.0'))).toBeNull();
});
