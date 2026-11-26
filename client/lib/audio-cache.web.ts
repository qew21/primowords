/* eslint-disable @typescript-eslint/no-unused-vars -- Web keeps the native API shape but ignores native cache options and prefetch arguments. */
import * as Crypto from 'expo-crypto';
import { getVocabularyAudioIdUrl } from './api';
import { getBundledWordAudioUri } from './bundled-word-audio.generated';
import { getWebContentLexicalData } from './web-content-study-data';
import { publicClientConfig } from './public-client-config';
import { getLocalStudyAudioUri } from './local-study-audio';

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
  return getAudioUrl(value);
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
  if (localUri) return localUri;
  if (filename) {
    const bundledUri = await getBundledWordAudioUri(filename);
    if (bundledUri) return bundledUri;
  }
  if (!word) return null;
  const normalized = normalizeAudioKey(word);
  const bundledFilename = getWebContentLexicalData().bundledWordAudioIndex.words[normalized];
  if (bundledFilename) {
    const bundledUri = await getBundledWordAudioUri(bundledFilename);
    if (!bundledUri) throw new Error('内容包中的单词音频索引与音频文件不匹配，请重新部署匹配的数据包。');
    return bundledUri;
  }
  if (publicClientConfig.localMode) return null;
  return getAudioUrl(word);
}

export function prefetchAudio(_filename: string | undefined, _word?: string) {
  // The browser fetches audio only on playback and relies on HTTP caching.
}
