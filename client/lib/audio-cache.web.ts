/* eslint-disable @typescript-eslint/no-unused-vars -- Web keeps the native API shape but ignores native cache options and prefetch arguments. */
import * as Crypto from 'expo-crypto';
import { getVocabularyAudioIdUrl } from './api';
import { getBundledWordAudioUri } from './bundled-word-audio.generated';
import { getWebContentLexicalData } from './web-content-study-data';
import { publicClientConfig } from './public-client-config';
import { getLocalStudyAudioUri } from './local-study-audio';

const WORD_AUDIO_CACHE = 'vocabulary-word-audio-v1';
const MAX_WORD_AUDIO_OBJECT_URLS = 8;
const wordAudioObjectUrls = new Map<string, string>();
const wordAudioPrefetches = new Map<string, Promise<void>>();

export class VocabularyExampleAudioMissingError extends Error {
  readonly audioId: string;

  constructor(audioId: string) {
    super(`Vocabulary example audio is not indexed (HTTP 404, audio ID ${audioId})`);
    this.name = 'VocabularyExampleAudioMissingError';
    this.audioId = audioId;
  }
}

export function isMissingRecording(error: unknown): boolean {
  return error instanceof Error && /\bHTTP 404\b/.test(error.message);
}

export function normalizeAudioKey(value: string) {
  return value.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
}

async function getAudioUrl(word: string): Promise<string | null> {
  const normalized = normalizeAudioKey(word);
  if (!normalized) return null;
  const audioId = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, normalized);
  return getVocabularyAudioIdUrl(audioId);
}

export async function getCachedWordAudioUri(value: string, _options: { timeoutMs?: number } = {}): Promise<string | null> {
  if (publicClientConfig.localMode) return getLocalAudioUri('', value);
  const uri = await getAudioUrl(value);
  return uri ? (await getCachedObjectUrl(uri)) ?? uri : null;
}

export function vocabularyExampleAudioKeys(
  word: string,
  example: string,
  questTarget?: { questId: number; itemId: string } | null,
): string[] {
  const keys: string[] = [];
  if (questTarget) keys.push(normalizeAudioKey(`__example_quest__ ${questTarget.questId} ${questTarget.itemId} ${word}`));
  if (example) keys.push(normalizeAudioKey(`__example_audio__ ${word} ${example}`));
  return keys;
}

// Browser HTTP caching owns remote playback; the native persistent-file cache
// is intentionally not emulated with localStorage.
export async function hasCachedVocabularyExampleAudio(_keys: readonly string[]): Promise<boolean> {
  return false;
}

export async function getCachedVocabularyExampleAudioUri(
  word: string,
  example: string,
  questTarget?: { questId: number; itemId: string } | null,
): Promise<string | null> {
  const keys = vocabularyExampleAudioKeys(word, example, questTarget);
  const key = keys[0];
  if (!key) return null;
  const audioId = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, key);
  return getVocabularyAudioIdUrl(audioId);
}

export async function getCachedRemoteAudioUri(_cacheKey: string, url: string, _timeoutMs = 10_000): Promise<string> {
  return url;
}

export async function getLocalAudioUri(filename: string, word?: string, _options: { timeoutMs?: number } = {}): Promise<string | null> {
  const localUri = word ? getLocalStudyAudioUri(word) : null;
  if (localUri) return (await getCachedObjectUrl(localUri)) ?? localUri;
  if (filename) {
    const bundledUri = await getBundledWordAudioUri(filename);
    if (bundledUri) return (await getCachedObjectUrl(bundledUri)) ?? bundledUri;
  }
  if (!word) return null;
  const normalized = normalizeAudioKey(word);
  const bundledFilename = getWebContentLexicalData().bundledWordAudioIndex.words[normalized];
  if (bundledFilename) {
    const bundledUri = await getBundledWordAudioUri(bundledFilename);
    if (!bundledUri) throw new Error('内容包中的单词音频索引与音频文件不匹配，请重新部署匹配的数据包。');
    return (await getCachedObjectUrl(bundledUri)) ?? bundledUri;
  }
  if (publicClientConfig.localMode) return null;
  const audioUri = await getAudioUrl(word);
  return audioUri ? (await getCachedObjectUrl(audioUri)) ?? audioUri : null;
}

async function getCachedObjectUrl(uri: string): Promise<string | null> {
  if (typeof caches === 'undefined' || typeof URL.createObjectURL !== 'function') return null;
  const cachedUri = wordAudioObjectUrls.get(uri);
  if (cachedUri) {
    wordAudioObjectUrls.delete(uri);
    wordAudioObjectUrls.set(uri, cachedUri);
    return cachedUri;
  }
  const cache = await caches.open(WORD_AUDIO_CACHE);
  const response = await cache.match(uri);
  if (!response) return null;
  const blob = await response.blob();
  if (!isPlayableAudio(response.headers.get('content-type') || blob.type, blob.size)) {
    throw new Error('本机缓存的单词音频格式无效，请联网重新下载。');
  }
  const objectUrl = URL.createObjectURL(blob);
  wordAudioObjectUrls.set(uri, objectUrl);
  while (wordAudioObjectUrls.size > MAX_WORD_AUDIO_OBJECT_URLS) {
    const oldest = wordAudioObjectUrls.keys().next().value;
    if (!oldest) break;
    const staleObjectUrl = wordAudioObjectUrls.get(oldest);
    wordAudioObjectUrls.delete(oldest);
    if (staleObjectUrl) URL.revokeObjectURL(staleObjectUrl);
  }
  return objectUrl;
}

function isPlayableAudio(contentType: string, byteLength: number) {
  return byteLength > 0 && (/^audio\//iu.test(contentType) || /^application\/octet-stream(?:\s*;|$)/iu.test(contentType));
}

async function prefetchWordAudio(filename: string | undefined, word: string) {
  const uri = await resolveWordAudioUri(filename, word);
  if (!uri || typeof caches === 'undefined' || !globalThis.navigator?.onLine) return;
  const existing = wordAudioPrefetches.get(uri);
  if (existing) return existing;
  const pending = (async () => {
    const cache = await caches.open(WORD_AUDIO_CACHE);
    if (await cache.match(uri)) return;
    const response = await fetch(uri);
    if (!response.ok) throw new Error(`单词音频下载失败（HTTP ${response.status}）`);
    const blob = await response.clone().blob();
    if (!isPlayableAudio(response.headers.get('content-type') || blob.type, blob.size)) {
      throw new Error('服务器返回的单词音频为空或格式无效，未写入本机缓存。');
    }
    await cache.put(uri, response);
  })();
  wordAudioPrefetches.set(uri, pending);
  try {
    await pending;
  } finally {
    if (wordAudioPrefetches.get(uri) === pending) wordAudioPrefetches.delete(uri);
  }
}

async function resolveWordAudioUri(filename: string | undefined, word: string): Promise<string | null> {
  const localUri = getLocalStudyAudioUri(word);
  if (localUri) return localUri;
  if (filename) {
    const bundledUri = await getBundledWordAudioUri(filename);
    if (bundledUri) return bundledUri;
  }
  const bundledFilename = getWebContentLexicalData().bundledWordAudioIndex.words[normalizeAudioKey(word)];
  if (bundledFilename) {
    const bundledUri = await getBundledWordAudioUri(bundledFilename);
    if (!bundledUri) throw new Error('内容包中的单词音频索引与音频文件不匹配，请重新部署匹配的数据包。');
    return bundledUri;
  }
  if (publicClientConfig.localMode) return null;
  return getAudioUrl(word);
}

export function prefetchAudio(filename: string | undefined, word?: string) {
  if (!word) return;
  void prefetchWordAudio(filename, word).catch(error => {
    console.warn('[word-audio-cache] 单词音频未能下载到本机缓存。', error);
  });
}
