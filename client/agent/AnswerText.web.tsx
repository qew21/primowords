import { useCallback, useRef, useState, type PointerEvent } from 'react';
import { Text, type StyleProp, type TextStyle } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { useAppTheme } from '../components/AppThemeProvider';
import { SentenceWordPanel, type SentenceContext } from '../components/SentenceWordPanel';
import { wordUnderPointer } from '../lib/word-under-pointer.web';
import { answerWordSelection } from './answer-word-selection';
import type { StorySource } from './story-agent';

type AnswerProps = {
  text: string;
  sources: StorySource[];
  english: boolean;
  onSource: (index: number) => void;
  style: StyleProp<TextStyle>;
};

export function AnswerText({ text, sources, english, onSource, style }: AnswerProps) {
  const { colors } = useAppTheme();
  const [selection, setSelection] = useState<SentenceContext | null>(null);
  const hold = useRef<{ x: number; y: number; timer: number } | null>(null);
  const selectable = /[a-z]/iu.test(text);
  const hint = english ? 'Hold a word or press Enter to look it up' : '长按英文单词查词，或按回车打开选词面板';
  const cancel = useCallback(() => {
    if (hold.current) window.clearTimeout(hold.current.timer);
    hold.current = null;
  }, []);
  useFocusEffect(useCallback(() => {
    return () => {
      cancel();
      setSelection(null);
    };
  }, [cancel, text]));

  function start(event: PointerEvent<HTMLSpanElement>) {
    cancel();
    if (!selectable || !event.isPrimary || event.button !== 0
      || (event.target instanceof Element && event.target.closest('button'))) return;
    const { clientX: x, clientY: y, currentTarget } = event;
    hold.current = { x, y, timer: window.setTimeout(() => {
      hold.current = null;
      if (!currentTarget.isConnected || !currentTarget.contains(document.elementFromPoint(x, y))) return;
      const token = wordUnderPointer(currentTarget, { clientX: x, clientY: y });
      if (!token) {
        setSelection(answerWordSelection(text, sources.length));
        return;
      }
      const prefix = document.createRange();
      prefix.setStart(currentTarget, 0);
      prefix.setEnd(token.node, token.start);
      setSelection(answerWordSelection(text, sources.length, prefix.toString().length));
    }, 400) };
  }

  return <>
    <Text selectable style={style}>
      <span tabIndex={selectable ? 0 : undefined} title={selectable ? hint : undefined}
        aria-description={selectable ? hint : undefined}
        onKeyDown={event => {
          if (selectable && event.key === 'Enter' && event.target === event.currentTarget && !event.repeat) {
            event.preventDefault();
            setSelection(answerWordSelection(text, sources.length));
          }
        }}
        onPointerDown={start} onPointerLeave={cancel} onPointerUp={cancel} onPointerCancel={cancel}
        onPointerMove={event => {
          const point = hold.current;
          if (point && Math.hypot(event.clientX - point.x, event.clientY - point.y) > 8) cancel();
        }}
        onContextMenu={event => { if (hold.current || selection) event.preventDefault(); }}>
        {sources.length ? text.split(/(\[[1-9]\d*\])/u).map((part, index) => {
          const sourceIndex = index % 2 === 1 ? Number(part.slice(1, -1)) - 1 : -1;
          const source = sources[sourceIndex];
          return source ? <button key={index} type="button"
            aria-label={english ? 'Source ' + (sourceIndex + 1) + ', ' + source.title : '出处 ' + (sourceIndex + 1) + '，' + source.title}
            style={{ color: colors.primaryDark, fontFamily: 'inherit', fontSize: 13, fontWeight: 600,
              textDecoration: 'underline', background: 'transparent', border: 0, padding: 0, cursor: 'pointer' }}
            onClick={() => onSource(sourceIndex)}>
            {part}
          </button> : part;
        }) : text}
      </span>
    </Text>
    {selection ? <SentenceWordPanel sentence={{ ...selection, excerptLabel: english ? 'AI-generated' : 'AI 生成' }}
      title={english ? 'AI · Word lookup' : 'AI · 选词'}
      onClose={() => setSelection(null)} /> : null}
  </>;
}
