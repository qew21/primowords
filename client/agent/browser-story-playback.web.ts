import { readPlaybackHistory } from '../lib/playback-history';

export async function readAccountQuestPlaybackHistory(_account: string) {
  const history = await readPlaybackHistory(_account);
  return history.filter(entry => entry.accountId === _account && entry.kind === 'quest'
    && Number.isSafeInteger(entry.questId) && typeof entry.version === 'string' && typeof entry.itemId === 'string');
}
