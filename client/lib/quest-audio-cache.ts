import { Directory, File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';
import { getQuestAudioUrl } from './api';
import { recordAppLog } from './app-logger';
import { pruneAudioCacheInBackground } from './audio-cache-eviction';
import type { VoiceLanguagePreference } from './voice-preferences';

const pendingDownloads = new Map<string, Promise<string>>();
const QUEST_AUDIO_DOWNLOAD_TIMEOUT_MS = 20_000;

function withDownloadTimeout<T>(promise: Promise<T>, dialogId: number, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Quest audio download timed out (${dialogId})`));
    }, timeoutMs);
    promise.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (error) => { clearTimeout(timer); reject(error); },
    );
  });
}

function cachedFile(dialogId: number, language: VoiceLanguagePreference) {
  const directory = new Directory(Paths.cache, language === 'en-US' ? 'quest-audio-v1' : `quest-audio-v1-${language}`);
  if (!directory.exists) directory.create({ intermediates: true, idempotent: true });
  return new File(directory, `${dialogId}.mp3`);
}

async function downloadQuestAudio(dialogId: number, language: VoiceLanguagePreference, target: File, timeoutMs: number) {
  const startedAt = Date.now();
  recordAppLog('info', ['[quest-audio] download started', { dialogId }]);
  try {
    await withDownloadTimeout(
      File.downloadFileAsync(getQuestAudioUrl(dialogId, language), target, { idempotent: true }),
      dialogId,
      timeoutMs,
    );
  } catch (error) {
    if (target.exists) target.delete();
    recordAppLog('error', ['[quest-audio] download failed', { dialogId, elapsedMs: Date.now() - startedAt }, error]);
    throw error;
  }
  if (!target.exists || target.size <= 0) {
    if (target.exists) target.delete();
    const error = new Error('Quest audio download is empty');
    recordAppLog('error', ['[quest-audio] download failed', { dialogId, elapsedMs: Date.now() - startedAt }, error]);
    throw error;
  }
  recordAppLog('info', ['[quest-audio] download completed', { dialogId, bytes: target.size, elapsedMs: Date.now() - startedAt }]);
  return target.uri;
}

export async function getCachedQuestAudioUri(
  dialogId: number,
  language: VoiceLanguagePreference = 'en-US',
  timeoutMs = QUEST_AUDIO_DOWNLOAD_TIMEOUT_MS,
): Promise<string> {
  if (Platform.OS === 'web') return getQuestAudioUrl(dialogId, language);
  const cacheKey = `${language}:${dialogId}`;
  const existing = pendingDownloads.get(cacheKey);
  if (existing) return existing;

  const pending = (async () => {
    const target = cachedFile(dialogId, language);
    if (target.exists && target.size > 0) return target.uri;
    if (target.exists) target.delete();
    const uri = await downloadQuestAudio(dialogId, language, target, timeoutMs);
    void pruneAudioCacheInBackground(target.parentDirectory).catch(() => undefined);
    return uri;
  })();
  pendingDownloads.set(cacheKey, pending);
  try {
    return await pending;
  } finally {
    pendingDownloads.delete(cacheKey);
  }
}
