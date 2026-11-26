import { useMemo, useState } from 'react';
import { useReadingProgress } from './useReadingProgress';

export type ReadingFilterMode = 'all' | 'unread' | 'completed';
export function useReadingFilter() {
  const state = useReadingProgress();
  const [mode, setMode] = useState<ReadingFilterMode>('all');
  const ids = mode === 'all' ? '' : JSON.stringify([...state.records.values()].flatMap(record => {
    if (!record.completed) return [];
    if (record.kind === 'quest') return [record.id];
    return [];
  }).sort());
  const filter = useMemo(() => mode === 'all' ? undefined : { mode, ids: JSON.parse(ids) as string[] }, [ids, mode]);
  return { mode, setMode, filter, ready: mode === 'all' || (state.ready && !state.error), error: state.error };
}
