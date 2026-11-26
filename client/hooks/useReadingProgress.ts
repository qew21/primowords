import { useCallback, useEffect, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { getReadingProgressSnapshot, loadReadingProgress, readingProgressKey, saveReadingProgress, subscribeReadingProgress, type ProgressUpdate } from '../lib/reading-progress';

export function useReadingProgress() {
  const state = useSyncExternalStore(subscribeReadingProgress, getReadingProgressSnapshot, getReadingProgressSnapshot);
  useEffect(() => {
    if (state.account && !state.ready && !state.error) void loadReadingProgress().catch(() => undefined);
  }, [state.account, state.ready, state.error]);
  return state;
}

// One durable record per whole item. Scroll writes are coalesced; blur and
// backgrounding flush the last position, without reading the content database.
export function useContentProgress(kind: 'quest', id: string | number) {
  const state = useReadingProgress();
  const key = readingProgressKey(kind, id);
  const record = state.records.get(key);
  const pending = useRef<ProgressUpdate | null>(null);
  const identity = `${state.account}:${key}`;
  const identityRef = useRef(identity);
  useLayoutEffect(() => { identityRef.current = identity; }, [identity]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flush = useCallback(() => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    if (!pending.current || !state.account) return;
    const patch = pending.current;
    pending.current = null;
    void saveReadingProgress(state.account, kind, String(id), patch).catch(() => {
      // Keep the operation available for a visible retry while this item lives.
      if (identityRef.current === identity) pending.current = { ...patch, ...pending.current };
    });
  }, [id, identity, kind, state.account]);
  const remember = useCallback((patch: ProgressUpdate, immediate = false) => {
    if (!state.account || !state.ready || state.error) return;
    pending.current = { ...pending.current, ...patch, progress: Math.max(pending.current?.progress ?? 0, patch.progress ?? 0), completed: pending.current?.completed || patch.completed };
    if (immediate) { flush(); return; }
    if (!timer.current) timer.current = setTimeout(flush, 800);
  }, [flush, state.account, state.error, state.ready]);
  useEffect(() => () => { flush(); pending.current = null; }, [flush]);
  useFocusEffect(useCallback(() => () => flush(), [flush]));
  useEffect(() => {
    const subscription = AppState.addEventListener('change', next => { if (next !== 'active') flush(); });
    return () => subscription.remove();
  }, [flush]);
  return { ...state, record, remember, retry: () => {
    void loadReadingProgress().then(flush).catch(() => undefined);
  } };
}

export function useContinuousProgress(kind: 'quest', id: string | number) {
  const content = useContentProgress(kind, id);
  const { remember, account } = content;
  const reading = useRef<{ key: string; start: number; at: number; latest: ProgressUpdate | null; timer: ReturnType<typeof setTimeout> | null }>({ key: '', start: 0, at: 0, latest: null, timer: null });
  const audio = useRef({ key: '', last: -2, count: 0, startedAtHead: false });
  const identity = `${account}:${kind}:${id}`;
  const beginReading = useCallback((position: number) => {
    const session = reading.current;
    if (session.key === identity && session.at) return;
    if (session.timer) clearTimeout(session.timer);
    reading.current = { key: identity, start: position, at: Date.now(), latest: null, timer: null };
  }, [identity]);
  const read = useCallback((patch: ProgressUpdate) => {
    const session = reading.current;
    if (session.key !== identity || !session.at) return;
    session.latest = patch;
    if (session.timer) clearTimeout(session.timer);
    const check = () => {
      session.timer = null;
      if (session !== reading.current || !session.latest) return;
      const latest = session.latest;
      const fromHead = session.start <= 0.01;
      const earned = fromHead || (latest.progress ?? 0) - session.start >= 0.02;
      if (!earned) return;
      remember({ ...latest, mode: 'read' }, true);
    };
    const minimumMs = patch.completed || session.start > 0.01 ? 6000 : 1500;
    if (!patch.completed && Date.now() - session.at >= minimumMs
      && (session.start <= 0.01 || (patch.progress ?? 0) - session.start >= 0.02)) {
      remember({ ...patch, mode: 'read' });
      return;
    }
    // A jump/fast fling alone is not reading. Give the visible text a dwell
    // interval, and cancel this pending qualification when leaving the page.
    session.timer = setTimeout(check, Math.max(1200, minimumMs - (Date.now() - session.at)));
  }, [identity, remember]);
  const finishedAudio = useCallback((index: number, total: number, patch: ProgressUpdate) => {
    if (total <= 0) return;
    const session = audio.current;
    if (session.key !== identity || session.last + 1 !== index) audio.current = { key: identity, last: index, count: 1, startedAtHead: index === 0 };
    else { session.last = index; session.count++; }
    if (audio.current.startedAtHead || audio.current.count >= 3) remember({ ...patch, mode: 'listen' }, true);
  }, [identity, remember]);
  useFocusEffect(useCallback(() => () => {
    if (reading.current.key !== identity && audio.current.key !== identity) return;
    if (reading.current.timer) clearTimeout(reading.current.timer);
    reading.current = { key: '', start: 0, at: 0, latest: null, timer: null };
    audio.current = { key: '', last: -2, count: 0, startedAtHead: false };
  }, [identity]));
  useEffect(() => {
    const subscription = AppState.addEventListener('change', next => {
      if (next === 'active') return;
      if (reading.current.timer) clearTimeout(reading.current.timer);
      reading.current = { key: '', start: 0, at: 0, latest: null, timer: null };
      audio.current = { key: '', last: -2, count: 0, startedAtHead: false };
    });
    return () => subscription.remove();
  }, []);
  useLayoutEffect(() => {
    if (!content.record || content.record.progress !== 0 || content.record.mode) return;
    if (reading.current.timer) clearTimeout(reading.current.timer);
    reading.current = { key: '', start: 0, at: 0, latest: null, timer: null };
    audio.current = { key: '', last: -2, count: 0, startedAtHead: false };
  }, [content.record]);
  return { ...content, beginReading, read, finishedAudio };
}
