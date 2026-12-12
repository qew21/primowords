import type { ReadingParagraph } from '../../shared/reading-library';
import { voiceReaderLanguageOptions } from './reader-language';

export type ReadingLanguage = 'zh' | 'en' | 'both';
// Imported text has three display modes, even when the edition has narration.
export const readingLanguages = voiceReaderLanguageOptions('en-US', false).filter(
  (entry): entry is { mode: ReadingLanguage; label: string } =>
    entry.mode === 'zh' || entry.mode === 'en' || entry.mode === 'both',
);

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
