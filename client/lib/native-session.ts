// A rejected remote credential does not invalidate this device's local
// account, pending edits or offline access. Never trigger navigation here.
type SessionChange = 'expired' | 'renewed' | 'reset';
let expired = false;
const listeners = new Set<(change: SessionChange) => void>();

export function getNativeSessionExpired() { return expired; }

export function subscribeNativeSession(listener: (change: SessionChange) => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function updateNativeSession(change: SessionChange) {
  if (expired === (change === 'expired')) return;
  expired = change === 'expired';
  for (const listener of [...listeners]) listener(change);
}
