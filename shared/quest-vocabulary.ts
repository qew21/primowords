import type { WordLevel } from './preferences';
import { wordMatchesLevel } from './word-levels';

type VocabularyEntry = {
  word: string;
  count: number;
  examLevel?: WordLevel;
};

function vocabularyKey(word: string) {
  return word.trim().toLocaleLowerCase();
}

/**
 * Keep the task vocabulary list aligned with the selected exam-level scope.
 * New content has an explicit examLevel; older bundled content falls back to
 * the generated word-level index.
 */
export function filterQuestVocabulary<T extends VocabularyEntry>(entries: readonly T[], levels: readonly WordLevel[]) {
  const filtered = entries.filter((entry) => entry.examLevel
    ? levels.includes(entry.examLevel)
    : levels.some((level) => wordMatchesLevel(entry.word, level)));
  const unique = new Map<string, T>();
  for (const entry of filtered) {
    const key = vocabularyKey(entry.word);
    const previous = unique.get(key);
    if (!previous) {
      unique.set(key, { ...entry });
      continue;
    }
    // Duplicate records can come from overlapping source lists. Keep the
    // largest occurrence count so the same dialogue is not counted twice.
    previous.count = Math.max(previous.count, entry.count);
    if (!previous.examLevel && entry.examLevel) previous.examLevel = entry.examLevel;
  }
  return [...unique.values()];
}
