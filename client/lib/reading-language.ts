import type { ReadingParagraph } from '../../shared/reading-library';

export const readingLanguages = [
  { mode: 'zh', label: '中文' },
  { mode: 'en', label: '英文' },
  { mode: 'both', label: '双语' },
] as const;
export type ReadingLanguage = typeof readingLanguages[number]['mode'];

// A mixed book may contain standalone paragraphs in either language. A
// single-language display may hide a translation, never an entire paragraph.
export function paragraphDisplay(p: ReadingParagraph, language: ReadingLanguage) {
  if (!p.en.trim()) {
    if (!p.zh?.trim()) throw new Error('段落缺少正文，请重新导入。');
    return 'zh';
  }
  if (!p.zh?.trim()) return 'en';
  return language === 'both' ? 'en-zh' : language;
}
