import { defaultStoryScope, resolveStoryScope, storyScopeLabel, latestStoryVersion, makeStoryScopePreference, pendingStoryScopeUpdate, sortStoryVersionsNewestFirst } from '../story-scope';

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

test('only opted-in scopes follow the newest readable version on reopen', () => {
  const fixed = makeStoryScopePreference('7.2.0', '7.2.0');
  const auto = { ...fixed, followLatest: true as const };
  const versions = ['7.2.0', '7.3.0'];
  const old = defaultStoryScope(fixed, versions);
  const current = defaultStoryScope(auto, versions);
  expect(storyScopeLabel(old, false)).toBe('截止 7.2');
  expect(storyScopeLabel(current, false)).toBe('最新 · 7.3');
  expect(pendingStoryScopeUpdate(versions, auto)).toBeNull();
  expect(pendingStoryScopeUpdate(versions, fixed)?.latest).toBe('7.3.0');
  expect(resolveStoryScope(old, ['7.4.0'])).toBe(old);
  expect(resolveStoryScope(current, ['7.4.0'])).toEqual({ kind: 'version', through: '7.4.0', followLatest: true });
  expect(resolveStoryScope(current, ['7.1.0'])).toMatchObject({ through: '7.1.0' });
  expect(resolveStoryScope({ kind: 'attached' }, versions)).toEqual({ kind: 'attached' });
  expect(() => defaultStoryScope(auto, [])).toThrow('没有可用');
  expect(storyScopeLabel({ kind: 'version', through: '7.3.1' }, false)).toBe('截止 7.3.1');
});
