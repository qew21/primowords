import { setAudioModeAsync, setIsAudioActiveAsync } from 'expo-audio';
import { Platform } from 'react-native';

type PlaybackMode = 'short' | 'continuous';
let requestedMode: PlaybackMode | undefined;
let pending: Promise<void> | undefined;

function applyPlaybackMode(mode: PlaybackMode, releaseSession = false) {
  if (!releaseSession && requestedMode === mode) return pending;

  requestedMode = mode;
  const task = (pending ?? Promise.resolve()).catch(() => undefined).then(async () => {
    try {
      if (releaseSession) await setIsAudioActiveAsync(false);
    } finally {
      await setAudioModeAsync({
        playsInSilentMode: true,
        shouldPlayInBackground: true,
        // Use a nonmixable session for continuous playback and Now Playing.
        interruptionMode: mode === 'continuous' ? 'doNotMix' : 'mixWithOthers',
      });
    }
  });
  pending = task;
  const clear = () => {
    if (pending === task) pending = undefined;
  };
  void task.then(clear, () => {
    if (pending === task) requestedMode = undefined;
    clear();
  });
  return task;
}

export async function initializePlaybackAudioMode() {
  try {
    await applyPlaybackMode('short');
  } catch (error) {
    throw new Error('音频播放模式初始化失败，请重试。', { cause: error });
  }
}

export function ensureShortPlaybackAudioMode() {
  if (Platform.OS !== 'ios') return;
  return applyPlaybackMode('short');
}

export function setContinuousPlaybackAudioMode(active: boolean) {
  if (Platform.OS !== 'ios') return;
  return applyPlaybackMode(active ? 'continuous' : 'short');
}

// The quest player keeps its session active across clips. Release it before
// another player applies its mode and starts using the shared iOS session.
export function releaseQuestPlaybackAudioSession() {
  if (Platform.OS !== 'ios') return;
  return applyPlaybackMode('short', true);
}
