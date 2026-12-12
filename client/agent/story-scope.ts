export type StoryScopePreference = {
  through: string;
  acknowledgedLatest: string;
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
  if (!latest || !preference || compareStoryVersions(latest, preference.acknowledgedLatest) <= 0) return null;
  return { through: preference.through, latest };
}

export function makeStoryScopePreference(through: string, latest: string): StoryScopePreference {
  return { through, acknowledgedLatest: latest };
}
