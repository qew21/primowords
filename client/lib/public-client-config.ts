export const publicClientConfig = {
  gameVoiceOrigin: process.env.EXPO_PUBLIC_GAME_VOICE_API_URL?.trim() ?? '',
  // Expo statically inlines direct EXPO_PUBLIC_* references for web builds.
  // Dynamic process.env[name] access remains undefined in the exported bundle.
  apiOrigin: process.env.EXPO_PUBLIC_API_URL?.trim() ?? '',
  apiEnvironment: process.env.EXPO_PUBLIC_API_ENVIRONMENT?.trim() || 'custom',
  localMode: process.env.EXPO_PUBLIC_LOCAL_MODE?.trim() === 'true',
  contentOrigin: process.env.EXPO_PUBLIC_CONTENT_BASE_URL?.trim()
    ?? process.env.EXPO_PUBLIC_EDGE_CONTENT_BASE_URL?.trim()
    ?? '',
  contentRevision: process.env.EXPO_PUBLIC_CONTENT_REVISION?.trim()
    ?? process.env.EXPO_PUBLIC_EDGE_CONTENT_REVISION?.trim()
    ?? '',
};
