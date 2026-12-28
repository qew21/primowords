import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { recordAppLog } from './app-logger';

const EXCHANGE_KEY = 'mobileSessionExchangeKey';
const RETRIES = [15_000, 60_000, 300_000];
const UNSUPPORTED_DELAY = 60 * 60_000;

export function isLegacyJwt(token: string | null | undefined): token is string {
  // Legacy mobile tokens have two compact JSON objects and an HS256
  // signature. This only selects the protocol. The server verifies the JWT.
  return !!token && /^eyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/.test(token);
}

// Persist this private key before sending it so a lost response is recoverable.
// Retain it across sign-out and keep it separate from the analytics identifier.
let pendingKey: string | undefined;
let keyRequest: Promise<string> | undefined;
function exchangeKey(): Promise<string> {
  if (!keyRequest) {
    keyRequest = (async () => {
      const stored = await SecureStore.getItemAsync(EXCHANGE_KEY);
      const key = stored ?? (pendingKey ??= Crypto.randomUUID());
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(key)) {
        throw new Error('Invalid session exchange key');
      }
      if (stored === null) await SecureStore.setItemAsync(EXCHANGE_KEY, key);
      pendingKey = undefined;
      return key;
    })().catch(error => { keyRequest = undefined; throw error; });
  }
  return keyRequest;
}

type Upgrade = {
  revision: number;
  jwt: string;
  endpoint: () => string;
  owner: () => Promise<string | undefined>;
  save: (userId: string, token: string) => Promise<void>;
};
type Job = Upgrade & { failures: number; request?: AbortController };
let job: Job | undefined;
let foreground = true;
let unsupportedUntil = 0;
let stoppedRevision: number | undefined;
let nextNetworkHint = 0;
let retry: ReturnType<typeof setTimeout> | undefined;

export function cancelDeviceSessionUpgrade() {
  clearTimeout(retry);
  const previous = job;
  if (previous) stoppedRevision = previous.revision;
  job = undefined;
  previous?.request?.abort();
}

export function startDeviceSessionUpgrade(upgrade: Upgrade) {
  if (stoppedRevision === upgrade.revision || job?.revision === upgrade.revision) return;
  cancelDeviceSessionUpgrade();
  nextNetworkHint = 0;
  job = { ...upgrade, failures: 0 };
  resume();
}

export function setNativeSessionForeground(active: boolean) {
  foreground = active;
  if (!active) clearTimeout(retry);
  else resume();
}

export function notifyBusinessRequestSucceeded() {
  // Bound recovery hints from concurrent successful business requests.
  if (foreground && job?.failures && !job.request && Date.now() >= nextNetworkHint) {
    nextNetworkHint = Date.now() + RETRIES[0];
    resume();
  }
}

function resume() {
  if (!foreground || !job || job.request) return;
  clearTimeout(retry);
  const delay = unsupportedUntil - Date.now();
  if (delay > 0) {
    retry = setTimeout(resume, delay);
    return;
  }
  const current = job;
  const request = new AbortController();
  current.request = request;
  void attempt(current, request).then(result => {
    if (current !== job) return;
    current.request = undefined;
    if (result === 'stop') {
      stoppedRevision = current.revision;
      job = undefined;
      return;
    }
    if (result === 'unsupported') {
      unsupportedUntil = Date.now() + UNSUPPORTED_DELAY;
      current.failures = 0;
      if (foreground) retry = setTimeout(resume, UNSUPPORTED_DELAY);
      return;
    }
    const wait = RETRIES[Math.min(current.failures++, RETRIES.length - 1)];
    if (foreground) retry = setTimeout(resume, wait);
  });
}

// Legacy sign-out was local and must still work offline. New servers can
// revoke an exchange that was already in flight when the user signed out.
export async function revokeLegacySession(endpoint: () => string, jwt: string) {
  const request = new AbortController();
  const timeout = setTimeout(() => request.abort(), 6000);
  try {
    const response = await fetch(endpoint(), {
      method: 'DELETE', headers: { Authorization: 'Bearer ' + jwt }, signal: request.signal,
    });
    if (!response.ok && response.status !== 401) recordAppLog('warn', ['[session-upgrade] revoke HTTP', response.status]);
  } catch {
    recordAppLog('warn', ['[session-upgrade] legacy sign-out offline']);
  } finally {
    clearTimeout(timeout);
  }
}

async function attempt(current: Job, request: AbortController) {
  let stage = 'read account';
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const userId = await current.owner();
    if (!userId || current !== job) return 'stop';
    stage = 'prepare key';
    const key = await exchangeKey();
    if (current !== job) return 'stop';
    if (!foreground) return 'retry';
    stage = 'request';
    timeout = setTimeout(() => request.abort(), 10_000);
    // Keep this separate from business 401 handling and diagnostics that
    // might log transport errors containing request or response material.
    const response = await fetch(current.endpoint(), {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + current.jwt, 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, exchangeKey: key }),
      signal: request.signal,
    });
    if (current !== job) return 'stop';
    if (!response.ok) {
      recordAppLog('info', ['[session-upgrade] HTTP', response.status]);
      if (response.status === 404 || response.status === 405) return 'unsupported';
      if (response.status === 408 || response.status === 429 || response.status >= 500) return 'retry';
      return 'stop';
    }
    stage = 'validate response';
    const data = await response.json() as { token?: unknown; userId?: unknown } | null;
    if (current !== job) return 'stop';
    if (data?.userId !== userId || typeof data.token !== 'string' || !/^device1\.[A-Za-z0-9_-]{43}$/.test(data.token)) {
      recordAppLog('warn', ['[session-upgrade] invalid response']);
      return 'stop';
    }
    stage = 'store credential';
    await current.save(userId, data.token);
    return 'stop';
  } catch {
    if (current !== job) return 'stop';
    recordAppLog('warn', ['[session-upgrade] deferred', stage]);
    return 'retry';
  } finally {
    clearTimeout(timeout);
  }
}
