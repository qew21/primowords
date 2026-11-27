// The generated index comes from ECDICT's explicit exchange field. Keep one
// shared source of truth for identity, search, cloze highlighting and examples.
// This file is intentionally CommonJS so Node and Metro share one JSON loader.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const wordFormIndex = require('./word-forms.generated.json');

if (wordFormIndex.schemaVersion !== 1
  || !wordFormIndex.headwordToForms
  || !wordFormIndex.uniqueHeadwordBySurface
  || !wordFormIndex.ambiguousHeadwords
  || !Array.isArray(wordFormIndex.ambiguousSurfaces)) {
  throw new Error('随包词形索引缺失或格式不受支持，请重新生成并打包匹配版本的词形数据。');
}

const ENGLISH_S_CONTRACTIONS = new Set([
  "he's", "here's", "how's", "it's", "let's", "she's", "that's", "there's",
  "what's", "when's", "where's", "who's", "why's",
]);

function normalizeVocabularyWord(value) {
  return String(value ?? '').trim().replace(/’/g, "'").replace(/[‐‑‒–—−]/g, '-').toLowerCase();
}

function hasVocabularyHeadword(value) {
  return Object.prototype.hasOwnProperty.call(wordFormIndex.headwordToForms, normalizeVocabularyWord(value));
}

/**
 * @param {string} word
 * @returns {Set<string>}
 */
function vocabularySurfaceForms(word) {
  const normalized = normalizeVocabularyWord(word);
  if (!normalized) return new Set();
  const indexedForms = wordFormIndex.headwordToForms[normalized];
  return new Set(Array.isArray(indexedForms) ? indexedForms : [normalized]);
}

/** @param {string} surface */
function vocabularyHeadwordCandidates(surface) {
  const normalized = normalizeVocabularyWord(surface);
  const headword = wordFormIndex.uniqueHeadwordBySurface[normalized];
  return typeof headword === 'string' ? [headword] : [];
}

/** Keep exact dictionary entries ahead of any source-linked inflection. */
function resolveWordFormHeadword(value, dictionaryEntries) {
  const normalized = normalizeVocabularyWord(value);
  if (!normalized || Object.prototype.hasOwnProperty.call(dictionaryEntries, normalized)) return normalized;
  const hasAmbiguousCandidates = Object.prototype.hasOwnProperty.call(wordFormIndex.ambiguousHeadwords, normalized);
  const uniqueCandidate = wordFormIndex.uniqueHeadwordBySurface[normalized];
  const candidates = hasAmbiguousCandidates
    ? wordFormIndex.ambiguousHeadwords[normalized]
    : (typeof uniqueCandidate === 'string'
      ? [uniqueCandidate]
      : []);
  const available = candidates.filter((headword) => Object.prototype.hasOwnProperty.call(dictionaryEntries, headword));
  return available.length === 1 ? available[0] : normalized;
}

/** A missing source relation stays exact; it is never guessed from a suffix. */
function vocabularyLookupTokens(value) {
  const normalized = normalizeVocabularyWord(value);
  if (!normalized) return [];
  if (hasVocabularyHeadword(normalized)) return [normalized];
  const [headword] = vocabularyHeadwordCandidates(normalized);
  return headword ? [normalized, headword] : [normalized];
}

/** Possessive clitics are separate from inflections; exclude common contractions. */
function vocabularyPossessiveBase(value) {
  const normalized = normalizeVocabularyWord(value);
  if (!/^[a-z]+(?:['-][a-z]+)*'s$/.test(normalized) || ENGLISH_S_CONTRACTIONS.has(normalized)) return null;
  return normalized.slice(0, -2);
}

function assertWordFormIndexRevision(revision) {
  if (wordFormIndex.ghosunRevision !== revision) {
    throw new Error('词根词源词典与词形索引版本不匹配，请重新生成并部署同一批静态内容。');
  }
}

exports.normalizeVocabularyWord = normalizeVocabularyWord;
exports.hasVocabularyHeadword = hasVocabularyHeadword;
exports.vocabularySurfaceForms = vocabularySurfaceForms;
exports.vocabularyHeadwordCandidates = vocabularyHeadwordCandidates;
exports.resolveWordFormHeadword = resolveWordFormHeadword;
exports.vocabularyLookupTokens = vocabularyLookupTokens;
exports.vocabularyPossessiveBase = vocabularyPossessiveBase;
exports.assertWordFormIndexRevision = assertWordFormIndexRevision;
