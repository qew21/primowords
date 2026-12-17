import AsyncStorage from '@react-native-async-storage/async-storage';

export const PLAYBACK_HISTORY_KEY = 'playbackHistory:v1';
export const MAX_HISTORY_ITEMS = 20;
let writeQueue = Promise.resolve();

export type PlaybackHistoryEntry = {
  id: string;
  kind: 'quest' | 'character';
  title: string;
  subtitle: string;
  playedAt: number;
  accountId?: string;
  questId?: number;
  version?: string;
  itemId?: string;
  dialogueIndex?: number;
  characterId?: string;
  voiceIndex?: number;
  voiceKind?: 'character' | 'battle';
};

export async function readPlaybackHistory(accountId?: string) {
  const raw = await AsyncStorage.getItem(PLAYBACK_HISTORY_KEY).catch(() => null);
  if (!raw) return [] as PlaybackHistoryEntry[];
  try {
    const value = JSON.parse(raw);
    if (!Array.isArray(value)) return [];
    return value.filter((item): item is PlaybackHistoryEntry => (
      item && (accountId === undefined || item.accountId === accountId) && typeof item.id === 'string' && (item.kind === 'quest' || item.kind === 'character')
      && typeof item.title === 'string' && typeof item.subtitle === 'string'
      && Number.isFinite(item.playedAt)
    )).slice(0, MAX_HISTORY_ITEMS);
  } catch {
    return [];
  }
}

export async function recordPlaybackHistory(entry: PlaybackHistoryEntry) {
  writeQueue = writeQueue.then(async () => {
    const current = await readPlaybackHistory();
    const next = [entry, ...current.filter((item) => item.id !== entry.id || (item.accountId && item.accountId !== entry.accountId))].slice(0, MAX_HISTORY_ITEMS);
    await AsyncStorage.setItem(PLAYBACK_HISTORY_KEY, JSON.stringify(next)).catch(() => undefined);
  }).catch(() => undefined);
  await writeQueue;
}
