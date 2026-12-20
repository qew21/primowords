// Primary destinations are peers, not a stack to retrace with system Back.
export const MAIN_TAB_BACK_BEHAVIOR = 'none' as const;

// Pushed root-level pages share the same native transition and iOS edge-swipe
// behavior so they stay consistent with the in-page Back control.
export const PUSHED_SCREEN_OPTIONS = {
  gestureEnabled: true,
  animation: 'slide_from_right',
} as const;

let questOpenSequence = 0;

export function createQuestOpenRequestId(now = Date.now()) {
  questOpenSequence = (questOpenSequence + 1) % Number.MAX_SAFE_INTEGER;
  return `${now.toString(36)}-${questOpenSequence.toString(36)}`;
}

// Tab navigation merges parameters. A study link is a fresh destination even
// when the last reader is still mounted or the same example is opened twice.
export function studyReaderParams(word: string) {
  return {
    word, openRequestId: createQuestOpenRequestId(), returnToStudy: '1', returnToHistory: undefined,
    characterId: undefined, voiceKind: undefined, voiceIndex: undefined, voiceLineId: undefined,
    questId: undefined, questVersion: undefined, section: undefined, itemId: undefined,
    targetText: undefined, audioPositionSeconds: undefined, audioFinished: undefined,
    autoPlayExample: undefined, continueToStudy: undefined, citationLanguage: undefined,
  };
}

export interface BackRouter {
  back: () => void;
  canGoBack: () => boolean;
}

export function handleBackPress(router: BackRouter, onBeforeBack?: () => boolean, onRootBack?: () => boolean) {
  if (onBeforeBack?.()) return true;
  if (!router.canGoBack()) return onRootBack?.() ?? false;

  router.back();
  return true;
}

export const EXIT_BACK_INTERVAL_MS = 2000;

export function isConfirmedExit(previousPressAt: number | null, now: number) {
  return previousPressAt !== null && now >= previousPressAt && now - previousPressAt < EXIT_BACK_INTERVAL_MS;
}

export function shouldCloseQuestDetailBeforeNavigation(hasDetail: boolean, actionType: string) {
  return hasDetail && ['GO_BACK', 'POP', 'POP_TO_TOP'].includes(actionType);
}
