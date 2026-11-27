import {
  hasVocabularyHeadword,
  normalizeVocabularyWord,
  vocabularyHeadwordCandidates,
  vocabularySurfaceForms,
} from '../../shared/study-word-forms.js';

export function questSearchTermVariants(term: string) {
  const normalized = normalizeVocabularyWord(term);
  if (!/^[a-z]+(?:['-][a-z]+)*$/i.test(normalized)) return normalized ? [normalized] : [];

  const exactHeadword = hasVocabularyHeadword(normalized);
  const headwords = exactHeadword ? [normalized] : vocabularyHeadwordCandidates(normalized);
  const variants = new Set([normalized]);
  if (headwords.length === 1) {
    for (const surface of vocabularySurfaceForms(headwords[0])) variants.add(surface);
  }
  return [...variants];
}

export function questSearchTermGroups(query: string) {
  return query.split(/\s+/).filter(Boolean).map(questSearchTermVariants);
}

export function questSearchTerms(query: string) {
  return query.split(/\s+/).filter(Boolean);
}

export function isCjkSearchTerm(term: string) {
  return /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(term);
}

export function matchesQuestSearchText(value: string, query: string) {
  const normalizedValue = normalizeVocabularyWord(value).replace(/[^\p{L}\p{N}'-]+/gu, ' ').trim();
  const normalizedQuery = normalizeVocabularyWord(query).replace(/[^\p{L}\p{N}'-]+/gu, ' ').trim();
  if (!normalizedQuery) return false;
  if (isCjkSearchTerm(normalizedQuery)) return normalizedValue.includes(normalizedQuery);
  if (!normalizedQuery.includes(' ')) {
    const valueTerms = new Set(normalizedValue.split(/\s+/).filter(Boolean));
    return questSearchTermVariants(normalizedQuery).some((variant) => valueTerms.has(variant));
  }
  return normalizedValue.includes(normalizedQuery);
}

export function findQuestSearchMatchIndex(value: string, query: string) {
  const normalizedValue = normalizeVocabularyWord(value).replace(/[^\p{L}\p{N}'-]+/gu, ' ').trim();
  const normalizedQuery = normalizeVocabularyWord(query).replace(/[^\p{L}\p{N}'-]+/gu, ' ').trim();
  if (!normalizedQuery) return -1;
  const candidates = normalizedQuery.includes(' ')
    ? [normalizedQuery]
    : questSearchTermVariants(normalizedQuery).sort((left, right) => right.length - left.length);
  let matchingCandidate: string | null = null;
  let firstIndex = Number.POSITIVE_INFINITY;
  for (const candidate of candidates) {
    const index = normalizedValue.indexOf(candidate);
    if (index >= 0 && index < firstIndex) {
      matchingCandidate = candidate;
      firstIndex = index;
    }
  }
  if (!matchingCandidate) return -1;

  // For ordinary text snippets normalization preserves positions until the
  // match. Account for punctuation collapsing to spaces before the phrase.
  const exactIndex = normalizeVocabularyWord(value).indexOf(matchingCandidate);
  return exactIndex >= 0 ? exactIndex : 0;
}
