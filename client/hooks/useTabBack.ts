import { useCallback, useEffect, useRef } from 'react';
import { BackHandler, Platform, ToastAndroid } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { DEFAULT_APP_LOCALE, type AppLocale } from '../../shared/preferences';
import { isConfirmedExit } from '../lib/navigation';
import { useSafeBack } from './useSafeBack';

// One focused screen owns system Back: internal view, pushed route, then exit.
export function useTabBack(onBeforeBack?: () => boolean, locale: AppLocale = DEFAULT_APP_LOCALE) {
  const lastBackPressAt = useRef<number | null>(null);
  useEffect(() => { lastBackPressAt.current = null; }, [locale, onBeforeBack]);
  useFocusEffect(useCallback(() => {
    lastBackPressAt.current = null;
    return () => { lastBackPressAt.current = null; };
  }, []));

  const closeInternalView = useCallback(() => {
    if (!onBeforeBack?.()) return false;
    lastBackPressAt.current = null;
    return true;
  }, [onBeforeBack]);

  const confirmExit = useCallback(() => {
    if (Platform.OS !== 'android') return false;
    const now = Date.now();
    if (isConfirmedExit(lastBackPressAt.current, now)) {
      lastBackPressAt.current = null;
      BackHandler.exitApp();
    } else {
      lastBackPressAt.current = now;
      ToastAndroid.show(locale === 'zh' ? '再按一次退出应用' : 'Press back again to exit', ToastAndroid.SHORT);
    }
    return true;
  }, [locale]);

  return useSafeBack(closeInternalView, undefined, confirmExit);
}
