import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Alert, Linking, Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Application from 'expo-application';
import { fetchMobileReleaseInfo } from '../lib/api';
import { recordAppLog } from '../lib/app-logger';
import {
  type AppVersionInfo,
  type MobileReleaseInfo,
  getStoreUpdateState,
} from '../lib/update-utils';

type UpdateCheckOptions = {
  manual?: boolean;
};

type UpdateContextValue = {
  versionInfo: AppVersionInfo;
  release: MobileReleaseInfo | null;
  checking: boolean;
  lastCheckedAt: string | null;
  statusText: string;
  storeUpdate: {
    available: boolean;
    required: boolean;
  };
  checkForUpdates: (options?: UpdateCheckOptions) => Promise<void>;
  openStore: () => Promise<void>;
};

const UpdateContext = createContext<UpdateContextValue | null>(null);

async function openStoreLink(url: string) {
  try {
    await Linking.openURL(url);
  } catch (error) {
    recordAppLog('warn', ['[update] open store', error]);
    Alert.alert('Please open the app store to update.');
  }
}

function getReleaseChannel() {
  const releaseChannel = Constants.expoConfig?.extra?.releaseChannel;
  return typeof releaseChannel === 'string' && releaseChannel ? releaseChannel : 'production';
}

function getAppVersionInfo(): AppVersionInfo {
  const expoVersion = Constants.expoConfig?.version || '1.0.0';
  const nativeVersion = Application.nativeApplicationVersion || expoVersion;
  const nativeBuildVersion =
    Application.nativeBuildVersion ||
    (typeof Constants.expoConfig?.android?.versionCode === 'number' ? String(Constants.expoConfig.android.versionCode) : null);

  return {
    appVersion: nativeVersion,
    buildNumber: nativeBuildVersion,
    channel: getReleaseChannel(),
    platform: Platform.OS,
  };
}

export function UpdateProvider({ children }: { children: ReactNode }) {
  const [release, setRelease] = useState<MobileReleaseInfo | null>(null);
  const [checking, setChecking] = useState(false);
  const [lastCheckedAt, setLastCheckedAt] = useState<string | null>(null);
  const [statusText, setStatusText] = useState('Store version check will run on startup.');
  const [versionInfo] = useState<AppVersionInfo>(() => getAppVersionInfo());
  const forceUpdateAlertShownRef = useRef(false);
  const checkingRef = useRef(false);
  const hasCheckedOnStartupRef = useRef(false);

  const storeUpdate = useMemo(
    () =>
      getStoreUpdateState(versionInfo.appVersion, release, {
        platform: versionInfo.platform,
        buildNumber: versionInfo.buildNumber,
      }),
    [release, versionInfo.appVersion, versionInfo.buildNumber, versionInfo.platform]
  );

  const openStore = useCallback(async () => {
    if (!release?.storeUrl) {
      return;
    }

    await openStoreLink(release.storeUrl);
  }, [release?.storeUrl]);

  const checkForUpdates = useCallback(
    async ({ manual = false }: UpdateCheckOptions = {}) => {
      if (checkingRef.current) {
        return;
      }

      checkingRef.current = true;
      setChecking(true);

      try {
        if (Platform.OS !== 'ios' && Platform.OS !== 'android') {
          setStatusText('Store version checks are available in the mobile app.');
          setLastCheckedAt(new Date().toISOString());
          return;
        }

        const nextRelease = await fetchMobileReleaseInfo(Platform.OS, versionInfo.channel, { forceRefresh: manual, installedVersion: `${versionInfo.appVersion}:${versionInfo.buildNumber}` });
        setRelease(nextRelease);
        setLastCheckedAt(new Date().toISOString());

        const nextStoreUpdate = getStoreUpdateState(versionInfo.appVersion, nextRelease, {
          platform: versionInfo.platform,
          buildNumber: versionInfo.buildNumber,
        });

        if (nextStoreUpdate.available) {
          setStatusText(`Store version ${nextRelease?.version} is available.`);
          if (manual) {
            if (nextRelease?.storeUrl) {
              Alert.alert('Update available', `Install version ${nextRelease.version} from the app store?`, [
                { text: 'Later', style: 'cancel' },
                { text: 'Open store', onPress: () => { void openStoreLink(nextRelease.storeUrl!); } },
              ]);
            } else {
              Alert.alert('Update available', `Version ${nextRelease?.version} is available from the app store.`);
            }
          }
        } else {
          setStatusText('The installed app store version is up to date.');
          if (manual) {
            Alert.alert('Up to date', 'You are using the latest app store version.');
          }
        }
      } catch (error) {
        recordAppLog('warn', ['[update] check', error]);
        if (manual) Alert.alert('Unable to check for updates. Please try again later.');
      } finally {
        checkingRef.current = false;
        setChecking(false);
      }
    },
    [versionInfo.appVersion, versionInfo.buildNumber, versionInfo.channel, versionInfo.platform]
  );

  useEffect(() => {
    if (hasCheckedOnStartupRef.current) {
      return;
    }

    hasCheckedOnStartupRef.current = true;
    void checkForUpdates();
  }, [checkForUpdates]);

  useEffect(() => {
    if (!release || !storeUpdate.required || !release.storeUrl || forceUpdateAlertShownRef.current) {
      return;
    }

    forceUpdateAlertShownRef.current = true;
    Alert.alert(
      'Native app update required',
      'A newer store build is required before you continue. Please update the app from the store.',
      [
        {
          text: 'Open store',
          onPress: () => {
            void openStore();
          },
        },
      ],
      { cancelable: false }
    );
  }, [openStore, release, storeUpdate.required]);

  const value = useMemo<UpdateContextValue>(
    () => ({
      versionInfo,
      release,
      checking,
      lastCheckedAt,
      statusText,
      storeUpdate,
      checkForUpdates,
      openStore,
    }),
    [checkForUpdates, checking, lastCheckedAt, openStore, release, statusText, storeUpdate, versionInfo]
  );

  return <UpdateContext.Provider value={value}>{children}</UpdateContext.Provider>;
}

export function useUpdateManager() {
  const context = useContext(UpdateContext);
  if (!context) {
    throw new Error('useUpdateManager must be used inside UpdateProvider');
  }
  return context;
}
