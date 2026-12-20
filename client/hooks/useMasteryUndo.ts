import { useCallback, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { recordAppLog } from '../lib/app-logger';
import type { enqueueUndoableMastery } from '../lib/study-sync-queue';

type Offer = {
  word: string;
  receipt: Awaited<ReturnType<typeof enqueueUndoableMastery>>;
  restore: () => Promise<void>;
  confirmed: () => Promise<void>;
};

// A later answer depends on this one. Settle the prior offer before accepting
// a new rating, leaving Study, or rebuilding the queue for a different day.
export function useMasteryUndo(english: boolean) {
  const [word, setWord] = useState<string | null>(null);
  const [error, setError] = useState('');
  const pending = useRef<Offer | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const take = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    const offer = pending.current;
    pending.current = null;
    setWord(null);
    return offer;
  }, []);
  const finish = useCallback(() => {
    const offer = take();
    if (!offer) return;
    void offer.receipt.finish().catch(caught => recordAppLog('warn', ['[mastery] release deferred', caught]));
    void offer.confirmed().catch(caught => recordAppLog('error', ['[mastery] completed list', caught]));
  }, [take]);
  const offer = useCallback((next: Offer) => {
    finish();
    setError('');
    pending.current = next;
    setWord(next.word);
    timer.current = setTimeout(finish, Math.max(0, next.receipt.deadline - Date.now()));
  }, [finish]);
  useFocusEffect(useCallback(() => {
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'background') finish();
    });
    return () => { subscription.remove(); finish(); };
  }, [finish]));
  const undo = async () => {
    if (pending.current && Date.now() >= pending.current.receipt.deadline) {
      finish();
      return;
    }
    const current = take();
    if (!current) return;
    setError('');
    try {
      await current.receipt.undo();
    } catch (caught) {
      recordAppLog('warn', ['[mastery] undo failed', caught]);
      if (Date.now() < current.receipt.deadline) offer(current);
      else void current.confirmed().catch(error => recordAppLog('error', ['[mastery] completed list', error]));
      setError(english ? 'Could not undo. Check the Mastered list.' : '撤销失败，请重试或查看「已掌握」列表。');
      return;
    }
    try {
      await current.restore();
    } catch (caught) {
      recordAppLog('error', ['[mastery] restore session', caught]);
      setError(english ? 'Undone. Reopen Study to refresh your session.' : '已撤销，请重新打开学习页刷新进度。');
    }
  };
  return { word, error, offer, finish, undo, dismissError: () => setError('') };
}
