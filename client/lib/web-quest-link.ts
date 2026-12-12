export const clearWebQuestLinkParams = {
  questId: undefined, questVersion: undefined, section: undefined, showStep: undefined, itemId: undefined,
  word: undefined, targetText: undefined, openRequestId: undefined, audioPositionSeconds: undefined,
  audioFinished: undefined, autoPlayExample: undefined, continueToStudy: undefined,
  returnToHistory: undefined, returnToStudy: undefined,
};

// Among reading links, only the public story preview may use questReturn.
// Never carry private reading locations or import data through login.
const STORY_PATH = '/reading';
const STORY_SEARCH = '?view=story';
const STORY_PREVIEW = STORY_PATH + STORY_SEARCH;

export function webQuestLoginReturn(pathname: string, search: string): string | undefined {
  if (pathname === STORY_PATH && search === STORY_SEARCH) return STORY_PREVIEW;
  // Playback and return instructions are meaningful only in the original tab.
  if (pathname !== '/quests') return undefined;
  const params = new URLSearchParams(search);
  const questId = params.get('questId');
  if (!questId || !/^[1-9][0-9]{0,14}$/.test(questId)) return undefined;
  const address = new URLSearchParams({ questId });
  const version = params.get('questVersion');
  if (version && /^\d+\.\d+\.\d+$/.test(version)) address.set('questVersion', version);
  const itemId = params.get('itemId');
  if (itemId && itemId.length <= 160) {
    address.set('itemId', itemId);
    const section = params.get('section');
    if (section === 'dialogue' || section === 'steps') address.set('section', section);
    if (section === 'steps' && params.get('showStep') === '1') address.set('showStep', '1');
  }
  return `/quests?${address}`;
}

export function validateWebQuestLoginReturn(href: unknown): string | undefined {
  if (href === STORY_PREVIEW) return STORY_PREVIEW;
  if (typeof href !== 'string' || href.length > 1000 || !href.startsWith('/quests?')) return undefined;
  return webQuestLoginReturn('/quests', href.slice('/quests'.length));
}
