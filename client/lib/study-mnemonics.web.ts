import { getWebContentLexicalData, getWebContentWordKnowledgeData } from './web-content-study-data';
import { lookupExactGhosunKnowledge, lookupGhosunKnowledge } from '../../shared/ghosun-knowledge';
import { isStandardVocabularyWord } from '../../shared/standard-vocabulary';
import { STUDY_MNEMONICS_REVISION, STUDY_VOCABULARY_COUNT } from './study-vocabulary-revision.generated';

function rootNotes(word: string, exact = false) {
  try { return (exact ? lookupExactGhosunKnowledge(word) : lookupGhosunKnowledge(word)).learningNotes; }
  catch { throw new Error(`内容包中的词根词缀内容无效「${word}」，请重新部署匹配的 Web 内容。`); }
}

export function lookupStudyMnemonics(rawWord: string): string[] {
  const word = rawWord.replace(/’/g, "'").trim().toLowerCase();
  const data = getWebContentWordKnowledgeData().studyMnemonics;
  const ghosun = getWebContentLexicalData().ghosun;
  if (data.schemaVersion !== 1 || data.count !== STUDY_VOCABULARY_COUNT || data.revision !== STUDY_MNEMONICS_REVISION
    || data.ghosunRevision !== ghosun.revision) {
    throw new Error('内容包中的助记资料版本不匹配，请重新部署匹配的 Web 内容。');
  }
  const entries = data.entries;
  if (!Object.hasOwn(entries, word)) {
    if (isStandardVocabularyWord(word)) throw new Error(`内容包中的助记索引缺少「${rawWord}」，请重新部署匹配的 Web 内容。`);
    return rootNotes(word);
  }
  const legacy = entries[word];
  if (legacy !== null && (!Array.isArray(legacy) || legacy.some(note => typeof note !== 'string' || !note.trim()))) {
    throw new Error(`内容包中的助记内容无效「${rawWord}」，请重新部署匹配的 Web 内容。`);
  }
  const roots = rootNotes(word);
  if (roots.length) return roots;
  if (legacy === null) {
    const exact = rootNotes(word, true);
    if (exact.length) return exact;
    throw new Error(`内容包中的词根词缀资料缺失「${rawWord}」，请重新部署匹配的 Web 内容。`);
  }
  return [...legacy];
}
