import { useEffect, useState } from 'react';
import { actionFailure } from '../lib/action-message';
import { getQuestReaderFontSize, subscribeQuestReaderFontSize, type QuestReaderFontSize } from '../lib/quest-font-size';

export function useQuestReaderFontSize(english: boolean) {
  const [fontSize, setFontSize] = useState<QuestReaderFontSize | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let pending = true;
    const unsubscribe = subscribeQuestReaderFontSize(size => {
      // A successful selection takes precedence over an earlier storage read.
      pending = false;
      setFontSize(size);
      setError('');
    });
    void getQuestReaderFontSize().then(size => {
      if (pending) setFontSize(size);
    }).catch(caught => {
      if (!pending) return;
      setFontSize(null);
      setError(actionFailure(caught, english
        ? 'Could not load text size. Retry or choose a dialogue text size in Me.'
        : '无法读取剧情字体，请重试或到「我的」重新选择字号。'));
    });
    return () => { pending = false; unsubscribe(); };
  }, [attempt, english]);
  return { fontSize, error, retry: () => { setError(''); setAttempt(current => current + 1); } };
}
