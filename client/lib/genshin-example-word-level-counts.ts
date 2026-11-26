import { WORD_LEVELS, type WordLevel } from '../../shared/preferences';
import { wordsForLevel } from '../../shared/word-levels';
import { hasLocalGenshinDialogueExample } from './word-knowledge';

let cachedCounts: Readonly<Record<WordLevel, number>> | null = null;

export function getGenshinExampleWordLevelCounts(): Readonly<Record<WordLevel, number>> {
  if (cachedCounts) return cachedCounts;
  const counts = {} as Record<WordLevel, number>;
  for (const level of WORD_LEVELS) {
    counts[level] = wordsForLevel(level).filter(hasLocalGenshinDialogueExample).length;
  }
  cachedCounts = counts;
  return counts;
}
