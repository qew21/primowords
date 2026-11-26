import { Directory, File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';

// Character and quest MP3s are materially larger than the bundled study samples.
// Keep a smaller per-cache working set and only prune after the cache has grown
// well beyond it, so normal playback does not pay the cleanup cost.
export const AUDIO_CACHE_KEEP_COUNT = 200;
export const AUDIO_CACHE_CLEANUP_THRESHOLD = 300;

const cleanupPromises = new Map<string, Promise<void>>();

function cleanup(directory: Directory) {
  const files = directory.list().filter((item): item is File => item instanceof File);
  if (files.length <= AUDIO_CACHE_CLEANUP_THRESHOLD) return;

  const dated = files.map((file) => {
    try {
      const info = file.info();
      return { file, modifiedAt: info.modificationTime ?? info.creationTime ?? 0 };
    } catch {
      return { file, modifiedAt: 0 };
    }
  }).sort((left, right) => left.modifiedAt - right.modifiedAt);

  const deleteCount = Math.max(0, dated.length - AUDIO_CACHE_KEEP_COUNT);
  for (const item of dated.slice(0, deleteCount)) {
    try { if (item.file.exists) item.file.delete(); } catch { /* Cache eviction is best effort. */ }
  }
}

export function pruneAudioCacheInBackground(directory: Directory) {
  const key = directory.uri;
  const existing = cleanupPromises.get(key);
  if (existing) return existing;
  const pending = Promise.resolve().then(() => cleanup(directory)).finally(() => cleanupPromises.delete(key));
  cleanupPromises.set(key, pending);
  return pending;
}

export function pruneKnownAudioCachesInBackground() {
  if (Platform.OS === 'web') return Promise.resolve();

  return Promise.all([
    new Directory(Paths.cache, 'deck-audio-v1'),
    new Directory(Paths.cache, 'quest-audio-v1'),
    new Directory(Paths.cache, 'quest-audio-v1-ja-JP'),
  ].map((directory) => {
    if (!directory.exists) return Promise.resolve();
    return pruneAudioCacheInBackground(directory);
  }));
}
