import { lookupQuestVocabularyDefinition, lookupSentencePhrase, lookupSentenceWord, sentenceParts } from '../sentence-tools';
import { lookupVocabularyExample, lookupWordKnowledge } from '../word-knowledge';
import { lookupExactGhosunPhonetic } from '../../../shared/ghosun-knowledge';
import { ghosunRevision } from '../../../shared/word-forms.generated.json';

const mockLexical = {
  retiredVocabulary: { words: [] },
  questDictionary: { entries: {} as Record<string, string[]> },
  phraseDictionary: { entries: {} },
  ghosun: { entries: {}, revision: ghosunRevision },
  definitionFallbacks: { definitions: {} as Record<string, unknown>, wordsWithoutDefinition: [] },
};
jest.mock('../character-voice-store', () => ({}));
jest.mock('../web-content-study-data', () => ({
  getWebContentLexicalData: () => mockLexical,
  getWebContentWordKnowledgeData: () => ({
    dictionary: {}, vocabularyOverrides: { entries: {} }, generatedExamples: { entries: {}, curatedSpeakerNamesByTarget: {} },
  }),
}));

test('reading "Constructor" does not resolve inherited JavaScript properties as definitions or examples', () => {
  const word = sentenceParts('Constructor arguments.')[0].word!;
  expect(word).toBe('constructor');
  expect(lookupQuestVocabularyDefinition(word)).toEqual({ found: false, definition: null });
  expect(lookupSentenceWord(word).definition).toBeNull();
  expect(lookupWordKnowledge(word)).toMatchObject({ definition: null, phonetic: null, learningNotes: [] });
  expect(lookupVocabularyExample(word)).toBeNull();
  expect(lookupSentencePhrase(word)).toBeNull();
});

test('preserves real headword and fallback entries even when a prototype has the same name', () => {
  mockLexical.definitionFallbacks.definitions = { constructor: '构造函数' };
  expect(lookupSentenceWord('constructor').definition).toBe('构造函数');
  mockLexical.questDictionary.entries = { constructor: ['', 'n. 建造者', 'n.'] };
  expect(lookupWordKnowledge('constructor').definition).toBe('n. 建造者');
  mockLexical.ghosun.entries = Object.create({ constructor: { phonetic: 'inherited' } });
  expect(lookupExactGhosunPhonetic('constructor')).toBeNull();
  mockLexical.ghosun.entries = { constructor: { phonetic: 'kənˈstrʌktə' } };
  expect(lookupExactGhosunPhonetic('constructor')).toBe('kənˈstrʌktə');
});

test('an invalid stored definition reports a data error', () => {
  mockLexical.definitionFallbacks.definitions = { malformed: ['wrong type'] };
  expect(() => lookupSentenceWord('malformed')).toThrow('补充释义格式错误');
});
