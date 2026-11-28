// Browser playback follows the browser's audio session and does not have the
// native iOS silent-switch or lock-screen audio-mode controls.
/* eslint-disable @typescript-eslint/no-unused-vars -- The parameter is retained for native call-site compatibility. */
export async function initializePlaybackAudioMode() {}
export async function ensureShortPlaybackAudioMode() {}
export async function setContinuousPlaybackAudioMode(_active: boolean) {}
export async function releaseQuestPlaybackAudioSession() {}
