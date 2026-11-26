// Browser-owned media and HTTP caches are managed by the browser. There is no
// native filesystem cache to prune on Web.
/* eslint-disable @typescript-eslint/no-unused-vars -- Web keeps the native API shape but ignores filesystem-only arguments. */
export const AUDIO_CACHE_KEEP_COUNT = 200;
export const AUDIO_CACHE_CLEANUP_THRESHOLD = 300;

export async function pruneAudioCacheInBackground(_directory: unknown) {}
export async function pruneKnownAudioCachesInBackground() {}
