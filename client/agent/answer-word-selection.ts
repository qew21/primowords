import { gameTextFragments } from '../../shared/game-text-fragments';

// A generated explanation is a study sentence, never a quest dialogue or its audio.
export function answerWordSelection(text: string, sourceCount: number, offset?: number) {
  const withoutCitations = (value: string) => value.replace(/[ \t]*\[([1-9]\d*)\]/gu,
    (marker, number) => Number(number) <= sourceCount ? '' : marker);
  if (offset === undefined) return { en: withoutCitations(text).trim(), zh: '' };

  // The browser measures UTF-16 text including inline citations. Keep the exact
  // occurrence under the pointer even when a word appears several times.
  const start = text.lastIndexOf('\n', offset) + 1;
  const end = text.indexOf('\n', offset);
  const paragraph = withoutCitations(text.slice(start, end < 0 ? undefined : end)).trim();
  const position = withoutCitations(text.slice(start, offset)).trimStart().length;
  const fragment = gameTextFragments(paragraph).find(item => item.start <= position && position < item.end);
  if (!fragment) throw new Error('Could not locate the selected word in the answer.');
  return { en: fragment.text, zh: '', initialWordOffset: position - fragment.start };
}
