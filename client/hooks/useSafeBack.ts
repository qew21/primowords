import { useCallback } from 'react';
import { BackHandler } from 'react-native';
import { useFocusEffect, useRouter, type Href } from 'expo-router';
import { handleBackPress } from '../lib/navigation';

export function useSafeBack(onBeforeBack?: () => boolean, returnToHref?: Href, onRootBack?: () => boolean) {
  const router = useRouter();
  const goBack = useCallback(() => {
    if (onBeforeBack?.()) return true;
    if (returnToHref) {
      if (router.canGoBack()) router.back();
      else router.replace(returnToHref);
      return true;
    }
    return handleBackPress(router, undefined, onRootBack);
  }, [onBeforeBack, onRootBack, returnToHref, router]);

  useFocusEffect(useCallback(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      return goBack();
    });
    return () => subscription.remove();
  }, [goBack]));

  return goBack;
}
