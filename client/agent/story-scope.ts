import type { StoryScope } from './story-turn';

export type StoryScopePreference = {
  through: string;
  acknowledgedLatest: string;
  followLatest?: true;
};

export type StoryScopeUpdate = {
  through: string;
  latest: string;
};

function versionParts(version: string) {
  const match = /^\D*(\d+)\.(\d+)\.(\d+)$/u.exec(version);
  return match ? match.slice(1).map(Number) : null;
}

export function compareStoryVersions(left: string, right: string) {
  const leftParts = versionParts(left);
  const rightParts = versionParts(right);
  if (leftParts && rightParts) {
    for (let index = 0; index < leftParts.length; index += 1) {
      if (leftParts[index] !== rightParts[index]) return leftParts[index] - rightParts[index];
    }
    return 0;
  }
  return left.localeCompare(right, undefined, { numeric: true, sensitivity: 'base' });
}

export function sortStoryVersionsNewestFirst(versions: readonly string[]) {
  return [...versions].sort((left, right) => compareStoryVersions(right, left));
}

export function latestStoryVersion(versions: readonly string[]) {
  return sortStoryVersionsNewestFirst(versions)[0] ?? null;
}

export function pendingStoryScopeUpdate(
  versions: readonly string[], preference: StoryScopePreference | null,
): StoryScopeUpdate | null {
  const latest = latestStoryVersion(versions);
  if (!latest || !preference || preference.followLatest || compareStoryVersions(latest, preference.acknowledgedLatest) <= 0) return null;
  return { through: preference.through, latest };
}

export function makeStoryScopePreference(through: string, latest: string): StoryScopePreference {
  return { through, acknowledgedLatest: latest };
}

export function resolveStoryScope(scope: StoryScope, versions: readonly string[]): StoryScope {
  if (scope.kind !== 'version' || !scope.followLatest) return scope;
  const latest = latestStoryVersion(versions);
  if (!latest) throw new Error('没有可用的剧情版本，请检查本地内容。');
  return { kind: 'version', through: latest, followLatest: true };
}

export function defaultStoryScope(preference: StoryScopePreference, versions: readonly string[]) {
  return resolveStoryScope({
    kind: 'version', through: preference.through, ...(preference.followLatest && { followLatest: true }),
  }, versions);
}

export function storyScopeLabel(scope: StoryScope, hasAnchor: boolean) {
  if (scope.kind === 'attached') return hasAnchor ? '仅所选任务' : '设置剧情范围';
  const version = scope.through.replace(/^(\d+\.\d+)\.0$/u, '$1');
  return scope.followLatest ? `最新 · ${version}` : `截止 ${version}`;
}
