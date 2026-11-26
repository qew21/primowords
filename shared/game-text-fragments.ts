import type { GameTextSentenceSource } from './saved-sentences';

export type GameTextParagraph = { index: number; text: string };
export type GameTextFragment = { text: string; start: number; end: number };
export const SHORT_GAME_TEXT_LENGTH = 400;

// Content fingerprints identify an exact local paragraph and selection. They
// are not security hashes and never replace validation of the resolved range.
export function gameTextHash(text: string) {
  let first = 0x811c9dc5;
  let second = 0x9e3779b9;
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    first = Math.imul(first ^ code, 0x01000193);
    second = Math.imul(second ^ code, 0x85ebca6b);
  }
  return (first >>> 0).toString(16).padStart(8, '0') + (second >>> 0).toString(16).padStart(8, '0');
}

export function gameTextParagraphs(content: string): GameTextParagraph[] {
  return content.split(/\n+/).map((text) => text.trim()).filter(Boolean).map((text, index) => ({ index, text }));
}

export function gameTextFragments(text: string): GameTextFragment[] {
  if (text.length <= SHORT_GAME_TEXT_LENGTH) return [{ text, start: 0, end: text.length }];
  const fragments: GameTextFragment[] = [];
  let start = 0;
  const append = (end: number) => {
    const raw = text.slice(start, end);
    const trimmed = raw.trim();
    if (trimmed) {
      const from = start + raw.indexOf(trimmed);
      fragments.push({ text: trimmed, start: from, end: from + trimmed.length });
    }
    start = end;
  };
  for (const match of text.matchAll(/[.!?。！？]+["'”’）)\]]*(?=\s|$)/g)) {
    const end = match.index! + match[0].length;
    const prefix = text.slice(start, match.index! + 1);
    // Keep common titles, initials and abbreviations with the following text.
    if (match[0] === '.' && /(?:\b(?:Mr|Mrs|Ms|Dr|Prof|St|Sr|Jr|vs|etc|No|Fig)|\b[A-Z]|\be\.g|\bi\.e)\.$/i.test(prefix)) continue;
    append(end);
  }
  append(text.length);
  return fragments;
}

export function gameTextSource(category: GameTextSentenceSource['category'], entryId: string, paragraph: GameTextParagraph, fragment: GameTextFragment): GameTextSentenceSource {
  if (!fragment.text || paragraph.text.slice(fragment.start, fragment.end) !== fragment.text) throw new Error('正文片段位置无效，请重新打开原文后收藏。');
  return { kind: 'gameText', category, entryId, paragraphIndex: paragraph.index, paragraphHash: gameTextHash(paragraph.text), start: fragment.start, end: fragment.end, textHash: gameTextHash(fragment.text) };
}

export function resolveGameTextFragment(content: string, source: GameTextSentenceSource) {
  const paragraphs = gameTextParagraphs(content);
  let paragraph = paragraphs[source.paragraphIndex];
  if (!paragraph || gameTextHash(paragraph.text) !== source.paragraphHash) {
    const matches = paragraphs.filter((item) => gameTextHash(item.text) === source.paragraphHash);
    if (matches.length !== 1) throw new Error('收藏片段的原文已变化或位置不唯一，请在原文中重新收藏。');
    paragraph = matches[0];
  }
  const text = paragraph.text.slice(source.start, source.end);
  if (source.end > paragraph.text.length || !text || gameTextHash(text) !== source.textHash) throw new Error('收藏片段与本地正文不一致，请更新内容或重新收藏。');
  return { paragraph, text };
}
