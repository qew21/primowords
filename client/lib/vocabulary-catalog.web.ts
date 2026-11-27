import { WORD_LEVELS, type WordLevel, type PhraseStudyLevel } from '../../shared/preferences';
import type { PhraseStudyItem } from './phrase-catalog';
import { getWebContentLexicalData } from './web-content-study-data';
import { lookupStudySearchDefinition } from './study-definitions';
import { filterVocabularyEntries } from '../../shared/vocabulary-search';
export { filterVocabularyEntries, getVocabularyInitials } from '../../shared/vocabulary-search';

export type LocalVocabularyEntry = {
  word: string;
  level: WordLevel | PhraseStudyLevel;
  definition: string | null;
  searchText: string;
  phraseId?: string;
  phraseStudyItem?: PhraseStudyItem;
};

let allWords: LocalVocabularyEntry[] | null = null;
const wordSelections = new Map<string, LocalVocabularyEntry[]>();
const phraseSelections = new WeakMap<PhraseStudyItem[], Map<string, LocalVocabularyEntry[]>>();

export function readBundledWordCatalog(levels: readonly WordLevel[] = WORD_LEVELS): LocalVocabularyEntry[] {
  if (!allWords) {
    const catalog = getWebContentLexicalData().wordCatalog;
    if (catalog.schemaVersion !== 4 || !catalog.entries.length) throw new Error('内容包中的单词目录版本或内容无效，请重新部署匹配的数据包。');
    const supported = new Set<string>(WORD_LEVELS);
    allWords = catalog.entries.map(([word, level]) => {
      const definition = lookupStudySearchDefinition(word);
      if (!word || !supported.has(level) || typeof definition !== 'string' || !definition.trim()) {
        throw new Error(`内容包中的单词目录内容无效或缺少释义「${word}」，请重新部署匹配的数据包。`);
      }
      return { word, level: level as WordLevel, definition: null, searchText: `${word.toLocaleLowerCase()}\n${definition.toLocaleLowerCase()}` };
    });
  }
  const included = new Set(levels);
  if (WORD_LEVELS.every((level) => included.has(level))) return allWords;
  const key = WORD_LEVELS.filter((level) => included.has(level)).join(',');
  const cached = wordSelections.get(key);
  if (cached) return cached;
  const selection = allWords.filter((item) => included.has(item.level as WordLevel));
  wordSelections.set(key, selection);
  if (wordSelections.size > 8) wordSelections.delete(wordSelections.keys().next().value!);
  return selection;
}

export function readBundledPhraseCatalog(items: PhraseStudyItem[], levels: readonly PhraseStudyLevel[]): LocalVocabularyEntry[] {
  let selections = phraseSelections.get(items);
  if (!selections) { selections = new Map(); phraseSelections.set(items, selections); }
  const included = new Set(levels);
  const key = [...included].sort().join(',');
  const cached = selections.get(key);
  if (cached) return cached;
  const selection = items.filter((item) => included.has(item.level)).map((item) => ({
    word: item.phrase, level: item.level, definition: item.definition, phraseId: item.id, phraseStudyItem: item,
    searchText: `${item.phrase.toLocaleLowerCase()}\n${item.definition.toLocaleLowerCase()}`,
  }));
  selections.set(key, selection);
  return selection;
}

export function searchBundledVocabulary(catalog: LocalVocabularyEntry[], query: string, initialLetter: string | null = null): LocalVocabularyEntry[] {
  return filterVocabularyEntries(catalog, query, initialLetter);
}
