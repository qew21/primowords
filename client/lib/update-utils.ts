export type SupportedMobilePlatform = 'android' | 'ios';

export type MobileReleaseInfo = {
  platform: SupportedMobilePlatform;
  channel: string;
  version: string;
  buildNumber: string | null;
  runtimeVersion: string | null;
  releaseNotes: string | null;
  minSupportedVersion: string | null;
  forceUpdate: boolean;
  storeUrl: string | null;
  updateBranch: string | null;
  updateMessage: string | null;
  publishedAt: string | null;
};

export type AppVersionInfo = {
  appVersion: string;
  buildNumber: string | null;
  channel: string;
  platform: string;
};

function normalizeVersion(version: string | null | undefined) {
  return (version || '')
    .trim()
    .split(/[.-]/)
    .map((part) => {
      const asNumber = Number.parseInt(part, 10);
      return Number.isFinite(asNumber) ? asNumber : 0;
    });
}

export function compareVersions(left: string | null | undefined, right: string | null | undefined) {
  const leftParts = normalizeVersion(left);
  const rightParts = normalizeVersion(right);
  const length = Math.max(leftParts.length, rightParts.length);

  for (let index = 0; index < length; index += 1) {
    const leftPart = leftParts[index] || 0;
    const rightPart = rightParts[index] || 0;
    if (leftPart > rightPart) return 1;
    if (leftPart < rightPart) return -1;
  }

  return 0;
}

export function getStoreUpdateState(
  currentVersion: string,
  release: MobileReleaseInfo | null,
  options?: { platform?: string; buildNumber?: string | null }
) {
  if (!release || (options?.platform !== 'android' && options?.platform !== 'ios')) {
    return { available: false, required: false };
  }

  const versionComparison = compareVersions(currentVersion, release.version);
  const newerVersionAvailable = versionComparison < 0;
  // Store build numbers can differ from the installed binary while the user-visible
  // app version is unchanged (for example after a republish). Only the version
  // name is authoritative for the update banner.
  const nativeUpdateAvailable = newerVersionAvailable;
  const minimumVersionRequired = release.minSupportedVersion
    ? compareVersions(currentVersion, release.minSupportedVersion) < 0
    : false;
  const forcedByPolicy = release.forceUpdate && nativeUpdateAvailable;

  return {
    available: nativeUpdateAvailable || minimumVersionRequired,
    required: minimumVersionRequired || forcedByPolicy,
  };
}
