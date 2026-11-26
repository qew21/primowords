import { wordsForLevels } from './word-levels';
import { WORD_LEVELS } from './preferences';

let words: Set<string> | null = null;

function getStandardVocabulary() {
  // On Web, the vocabulary is loaded asynchronously from the configured
  // Static content version. Keep importing shared API modules safe before
  // the startup content gate has completed; still fail visibly if a caller
  // tries to use the vocabulary before initialization.
  if (!words) words = new Set(wordsForLevels(WORD_LEVELS));
  return words;
}

export function isStandardVocabularyWord(word: string) {
  return getStandardVocabulary().has(word.trim().toLowerCase());
}
