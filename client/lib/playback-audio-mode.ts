import { setAudioModeAsync } from 'expo-audio';
import { Platform } from 'react-native';

type PlaybackMode = 'short' | 'continuous';
let requestedMode: PlaybackMode | undefined;
let pending: Promise<void> | undefined;

function applyPlaybackMode(mode: PlaybackMode) {
  if (pending && requestedMode === mode) return pending;
  if (!pending && requestedMode === mode) return;

  requestedMode = mode;
  const task = (pending ?? Promise.resolve()).catch(() => undefined).then(async () => {
    await setAudioModeAsync({
      playsInSilentMode: true,
      shouldPlayInBackground: true,
      // iOS requires a nonmixable session for Now Playing and lock screen
      // controls. Only an active continuous task playback uses that mode.
      interruptionMode: mode === 'continuous' ? 'doNotMix' : 'mixWithOthers',
    });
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
