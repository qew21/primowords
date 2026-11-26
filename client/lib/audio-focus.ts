export type AudioStopReason = 'focus-change' | 'sleep-timer-expired';
type AudioStopHandler = (reason?: AudioStopReason) => void;

let activeOwner: symbol | null = null;
const stopHandlers = new Map<symbol, AudioStopHandler>();

export function registerAudioFocus(owner: symbol, stop: AudioStopHandler) {
  stopHandlers.set(owner, stop);
  return () => {
    stopHandlers.delete(owner);
    if (activeOwner === owner) activeOwner = null;
  };
}

export function claimAudioFocus(owner: symbol) {
  if (activeOwner === owner) return;
  const previousOwner = activeOwner;
  activeOwner = owner;
  if (previousOwner) stopHandlers.get(previousOwner)?.('focus-change');
}

export function releaseAudioFocus(owner: symbol) {
  if (activeOwner === owner) activeOwner = null;
}

export function stopActiveAudio(reason: AudioStopReason = 'focus-change') {
  const owner = activeOwner;
  if (!owner) return false;
  stopHandlers.get(owner)?.(reason);
  return true;
}
