import { Platform } from 'react-native';
import { PHRASE_LEVEL_ONE, PHRASE_LEVEL_TWO, STUDY_LEVELS, type StudyLevel } from '../../shared/preferences';
import { wordLevelCounts } from '../../shared/word-levels';
import { getGenshinExampleWordLevelCounts } from './genshin-example-word-level-counts';
import { PHRASE_ONE_COUNT, PHRASE_TWO_COUNT } from './phrase-study-counts';
import { publicClientConfig } from './public-client-config';
import { getFilterNonGenshinExamples } from './study-preferences';
import { getWebContentLexicalData, initializeWebContentStudyData } from './web-content-study-data';

// Load on opening the picker only. Reading-only users need no study catalog.
export async function loadStudyLevelCounts(): Promise<Record<StudyLevel, number>> {
  const filtered = await getFilterNonGenshinExamples();
  if (Platform.OS === 'web') {
    await initializeWebContentStudyData(filtered ? 'word-knowledge' : 'lexical');
  }
  const words = filtered ? getGenshinExampleWordLevelCounts() : wordLevelCounts;
  const demo = Platform.OS === 'web' && publicClientConfig.localMode;
  const phrases = demo ? getWebContentLexicalData().phraseDictionary.studyPhrases : null;
  const counts = {
    ...words,
    [PHRASE_LEVEL_ONE]: phrases ? phrases.filter(item => item.level === PHRASE_LEVEL_ONE).length : PHRASE_ONE_COUNT,
    [PHRASE_LEVEL_TWO]: phrases ? phrases.filter(item => item.level === PHRASE_LEVEL_TWO).length : PHRASE_TWO_COUNT,
  };
  for (const level of STUDY_LEVELS) {
    if (!Number.isSafeInteger(counts[level]) || counts[level] < 0) {
      throw new Error(`Invalid study catalog count for ${level}`);
    }
  }
  return counts;
}
