import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState } from 'react-native';
import { stopActiveAudio } from './audio-focus';

const DURATION_KEY = 'playbackPreference:autoplaySleepMinutes:v1';
const DEADLINE_KEY = 'playbackState:autoplaySleepDeadline:v1';
const EXPIRED_KEY = 'playbackState:autoplaySleepExpired:v1';
const MAX_CUSTOM_MINUTES = 180;

export type AutoplaySleepTimerSnapshot = {
  durationMinutes: number;
  endsAt: number | null;
  expired: boolean;
};

const listeners = new Set<(snapshot: AutoplaySleepTimerSnapshot) => void>();
let snapshot: AutoplaySleepTimerSnapshot = { durationMinutes: 0, endsAt: null, expired: false };
let snapshotLoaded = false;
let timer: ReturnType<typeof setInterval> | null = null;
let appStateSubscription: ReturnType<typeof AppState.addEventListener> | null = null;

function parseDuration(value: string | null) {
  if (value === null) return 0;
  const minutes = Number(value);
  if (!Number.isInteger(minutes) || minutes < 0 || minutes > MAX_CUSTOM_MINUTES) {
    throw new Error('自动播放定时关闭设置无效，请在“我的 → 设置”中重新选择时长。');
  }
  return minutes;
}

function publish(next: AutoplaySleepTimerSnapshot) {
  snapshot = next;
  snapshotLoaded = true;
  for (const listener of listeners) listener(snapshot);
}

function stopTicker() {
  if (timer) clearInterval(timer);
  timer = null;
  appStateSubscription?.remove();
  appStateSubscription = null;
}

function expire() {
  const expiredDeadline = snapshot.endsAt;
  stopTicker();
  publish({ ...snapshot, endsAt: null, expired: true });
  stopActiveAudio('sleep-timer-expired');
  void (async () => {
    const storedDeadline = await AsyncStorage.getItem(DEADLINE_KEY);
    if (storedDeadline !== String(expiredDeadline)) return;
    await AsyncStorage.removeItem(DEADLINE_KEY);
    await AsyncStorage.setItem(EXPIRED_KEY, '1');
  })().catch((error) => {
    console.warn('[autoplay-sleep-timer] could not persist expired state', error);
  });
}

function startTicker() {
  if (timer) return;
  timer = setInterval(() => {
    if (snapshot.endsAt !== null && Date.now() >= snapshot.endsAt) expire();
    else publish({ ...snapshot });
  }, 1000);
  appStateSubscription = AppState.addEventListener('change', (state) => {
    if (state !== 'active') return;
    if (snapshot.endsAt !== null && Date.now() >= snapshot.endsAt) expire();
    else publish({ ...snapshot });
  });
}

export async function readAutoplaySleepTimer(): Promise<AutoplaySleepTimerSnapshot> {
  const [rawDuration, rawDeadline, rawExpired] = await Promise.all([
    AsyncStorage.getItem(DURATION_KEY),
    AsyncStorage.getItem(DEADLINE_KEY),
    AsyncStorage.getItem(EXPIRED_KEY),
  ]);
  const durationMinutes = parseDuration(rawDuration);
  if (rawExpired !== null && rawExpired !== '0' && rawExpired !== '1') {
    throw new Error('自动播放定时状态无法读取，请在“我的 → 设置”中重新选择时长。');
  }
  const expired = rawExpired === '1';
  const parsedDeadline = rawDeadline === null ? null : Number(rawDeadline);
  if (parsedDeadline !== null && (!Number.isSafeInteger(parsedDeadline) || parsedDeadline <= 0)) {
    throw new Error('自动播放定时状态无法读取，请在“我的 → 设置”中关闭后重新设置。');
  }
  const endsAt = !expired && parsedDeadline !== null && parsedDeadline > Date.now() ? parsedDeadline : null;
  if (parsedDeadline !== null && endsAt === null) {
    await AsyncStorage.removeItem(DEADLINE_KEY);
    const didExpire = expired || parsedDeadline <= Date.now();
    if (didExpire) await AsyncStorage.setItem(EXPIRED_KEY, '1');
    publish({ durationMinutes, endsAt: null, expired: didExpire });
    stopTicker();
    if (didExpire) stopActiveAudio('sleep-timer-expired');
    return snapshot;
  }
  const next = { durationMinutes, endsAt, expired };
  publish(next);
  if (endsAt !== null) startTicker();
  else stopTicker();
  return next;
}

export function subscribeAutoplaySleepTimer(listener: (snapshot: AutoplaySleepTimerSnapshot) => void) {
  listeners.add(listener);
  if (snapshotLoaded) listener(snapshot);
  return () => listeners.delete(listener);
}

/** Clear an expired-session latch after the user explicitly re-enables autoplay. */
export async function resetAutoplaySleepTimerSession(): Promise<void> {
  const current = snapshotLoaded ? snapshot : await readAutoplaySleepTimer();
  if (!current.expired) return;
  await AsyncStorage.removeItem(EXPIRED_KEY);
  publish({ ...current, expired: false });
}

export async function setAutoplaySleepDuration(minutes: number): Promise<AutoplaySleepTimerSnapshot> {
  if (!Number.isInteger(minutes) || minutes < 0 || minutes > MAX_CUSTOM_MINUTES) {
    throw new Error('定时时长必须是 0 到 180 分钟之间的整数。');
  }
  let previous = snapshotLoaded ? snapshot : null;
  if (!previous) {
    const rawDeadline = await AsyncStorage.getItem(DEADLINE_KEY);
    const deadline = rawDeadline === null ? null : Number(rawDeadline);
    if (deadline !== null && (!Number.isSafeInteger(deadline) || deadline <= 0)) {
      throw new Error('自动播放定时状态无法读取，请先重启应用后重试。');
    }
    previous = { durationMinutes: 0, endsAt: deadline !== null && deadline > Date.now() ? deadline : null, expired: false };
  }
  await AsyncStorage.setItem(DURATION_KEY, String(minutes));
  await AsyncStorage.removeItem(EXPIRED_KEY);
  let endsAt = previous.endsAt;
  if (endsAt !== null) {
    endsAt = minutes === 0 ? null : Date.now() + minutes * 60_000;
    if (endsAt === null) await AsyncStorage.removeItem(DEADLINE_KEY);
    else await AsyncStorage.setItem(DEADLINE_KEY, String(endsAt));
  }
  const next = { durationMinutes: minutes, endsAt, expired: false };
  publish(next);
  if (endsAt !== null) startTicker();
  else stopTicker();
  return next;
}

/** Start the countdown when an automatic playback session actually begins. */
export async function startAutoplaySleepTimer(newSession = false): Promise<boolean> {
  let current = snapshotLoaded ? snapshot : await readAutoplaySleepTimer();
  if (current.expired) {
    if (!newSession) return false;
    await AsyncStorage.removeItem(EXPIRED_KEY);
    current = { ...current, expired: false };
    publish(current);
  }
  if (current.endsAt !== null) {
    if (Date.now() >= current.endsAt) {
      expire();
      return false;
    }
    return true;
  }
  if (current.durationMinutes === 0) return true;
  const endsAt = Date.now() + current.durationMinutes * 60_000;
  await AsyncStorage.setItem(DEADLINE_KEY, String(endsAt));
  publish({ ...current, endsAt });
  startTicker();
  return true;
}
