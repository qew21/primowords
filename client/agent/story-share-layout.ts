import type { StoryShareContent } from './story-share';
import { posterTheme } from '../lib/poster-theme';

export const { width: posterWidth, margin } = posterTheme;
export const bodyWidth = posterWidth - margin * 2;
const sans = 'Arial, "PingFang SC", "Microsoft YaHei", sans-serif';
const serif = 'Georgia, "Times New Roman", "Songti SC", "Microsoft YaHei", serif';

// Measurements are in logical pixels. Preview and download have the same line breaks.
export const styles = {
  prompt: { font: 'bold 25px ' + serif, height: 35, color: posterTheme.title, inset: 0 },
  learner: { font: '17px ' + sans, height: 26, color: '#50655f', inset: 16 },
  reply: { font: '17px ' + sans, height: 29, color: '#213f39', inset: 0 },
  example: { font: 'bold 20px ' + serif, height: 29, color: '#116759', inset: 0 },
  source: { font: '14px ' + sans, height: 22, color: '#47675e', inset: 0 },
};

type Section = keyof typeof styles;
type Measure = (font: string, text: string) => number;
export type Block = {
  kind: Section;
  lines: string[];
  label?: string;
  gap: number;
};
export type PosterPage = { blocks: Block[]; height: number };
export const labelHeight = 28;
export const top = 98;
export const footerHeight = 116;
const bodyLimit = 608;
// Allow space for a two-line source caption rather than orphaning it on a new image.
const sourceLimit = bodyLimit + 22 + labelHeight + 2 * styles.source.height;

// Keep English words, punctuation and emoji intact. A token wider than the
// page (e.g. a URL) may still split at grapheme boundaries.
const closing = /^[,.;:!?)\]}，。？！、；：”’」』》）…]/u;
const opening = /[([{“‘《「『（]$/u;
const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
function graphemes(text: string) {
  return segmenter ? Array.from(segmenter.segment(text), part => part.segment) : Array.from(text);
}

export function wrapParagraph(text: string, width: number, measure: (value: string) => number, heading = false): string[] {
  const parts: string[] = [];
  for (const word of text.match(/\s+|[a-zA-Z0-9À-ž]+(?:[.’'-][a-zA-Z0-9À-ž]+)*|\[\d+\]|[^\sA-Za-z0-9À-ž[]+|./gu) ?? []) {
    const pieces = /^[a-zA-Z0-9À-ž\s]|\[\d+\]/u.test(word) && measure(word) <= width ? [word] : graphemes(word);
    for (const piece of pieces) {
      const index = parts.length - 1;
      if (index >= 0 && (closing.test(piece) || opening.test(parts[index])) && measure(parts[index] + piece) <= width) {
        parts[index] += piece;
      } else parts.push(piece);
    }
  }
  function wrap(limit: number) {
    const lines: string[] = [];
    let current = '';
    for (const piece of parts) {
      if (current && measure(current + piece) > limit) {
        if (current.trim()) lines.push(current.trimEnd());
        current = '';
      }
      current += current ? piece : piece.trimStart();
    }
    if (current.trim()) lines.push(current.trimEnd());
    return lines;
  }
  const lines = wrap(width);
  // Balance short headings and avoid dangling one-word endings without
  // shrinking the font or increasing the number of lines.
  if (lines.length > 1 && lines.length <= 6 && (heading || measure(lines[lines.length - 1]) < width / 4)) {
    for (const ratio of heading ? [0.58, 0.68, 0.78, 0.88, 0.94] : [0.94, 0.88, 0.82]) {
      const next = wrap(width * ratio);
      if (next.length === lines.length && (heading || measure(next[next.length - 1]) >= width / 4)) return next;
    }
  }
  return lines;
}

export function layoutStoryShare(content: StoryShareContent, measure: Measure): PosterPage[] {
  const { prompt, learner, practice, reply, english, sources } = content;
  const ai = practice ? (english ? 'AI feedback' : 'AI 点评') : (english ? 'AI response' : 'AI 回答');
  const sourceLabel = english ? 'Quest' : '任务出处';
  const pages: PosterPage[] = [];
  let page: PosterPage = { blocks: [], height: 0 };
  const addPage = () => {
    if (page.blocks.length) pages.push(page);
    page = { blocks: [], height: 0 };
  };
  function add(kind: Section, text: string, label?: string, gap = 20) {
    const style = styles[kind];
    const continuation = kind === 'source' ? sourceLabel : kind === 'example' ? ai : label;
    const limit = kind === 'source' ? sourceLimit : bodyLimit;
    for (const paragraph of text.split(/\r?\n/u)) {
      const lines = wrapParagraph(paragraph.trim(), bodyWidth - style.inset, s => measure(style.font, s), kind === 'prompt');
      if (!lines.length) continue;
      let index = 0;
      while (index < lines.length) {
        const caption = page.blocks.length ? label : continuation;
        const space = (page.blocks.length ? gap : 0) + (caption ? labelHeight : 0);
        let count = Math.floor((limit - page.height - space) / style.height);
        const left = lines.length - index;
        if (count < Math.min(2, left) || (count < left && left <= 3)) {
          addPage();
          continue;
        }
        if (left === count + 1 && count > 2) count--;
        const chunk = lines.slice(index, index + count);
        page.blocks.push({ kind, gap: page.blocks.length ? gap : 0, label: caption, lines: chunk });
        page.height += space + chunk.length * style.height;
        index += chunk.length;
        if (index < lines.length) addPage();
      }
      label = undefined;
      gap = 10;
    }
  }

  if (prompt) add('prompt', prompt);
  if (learner) add('learner', learner, english ? 'My answer' : '我的回答');
  // The tutor appends its English example after a paragraph break.
  const example = practice && !english && /\n\n([^\n]+)$/u.exec(reply);
  if (example && /[a-z]/iu.test(example[1]) && !/\p{Script=Han}/u.test(example[1])) {
    add('reply', reply.slice(0, example.index), ai);
    add('example', example[1], undefined, 12);
  } else add('reply', reply, ai);
  sources.forEach(({ title, numbers }, index) => {
    const prefix = numbers.length ? numbers.map(n => '[' + n + ']').join(' ') + '  ' : '';
    add('source', prefix + title, index === 0 ? sourceLabel : undefined, index ? 4 : 22);
  });
  addPage();
  return pages;
}
