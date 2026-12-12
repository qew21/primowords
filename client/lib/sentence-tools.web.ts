import { lookupExactGhosunPhonetic } from './content-knowledge-helpers.web';
import { selectLocalPhonetic } from '../../shared/phonetics.js';
import { normalizeVocabularyWord } from '../../shared/study-word-forms.js';
import { getWebContentLexicalData } from './web-content-study-data';

export const MAX_SELECTED_WORDS = 20;
export const normalizeSentenceWord = (word: string) => normalizeVocabularyWord(word);

// Arbitrary reading text can contain real words such as "constructor".
export function ownDictionaryEntry<T>(entries: Readonly<Record<string, T>>, key: string): T | undefined {
  return Object.hasOwn(entries, key) ? entries[key] : undefined;
}

export function sentenceParts(text: string) {
  return text.split(/([A-Za-z]+(?:['’][A-Za-z]+|[-‐‑‒–—−][A-Za-z]+)*)/g).filter(Boolean).map((partText) => ({
    text: partText,
    word: /^[A-Za-z]+(?:['’][A-Za-z]+|[-‐‑‒–—−][A-Za-z]+)*$/.test(partText) ? normalizeSentenceWord(partText) : null,
  }));
}

export function lookupSentenceWord(word: string) {
  const data = getWebContentLexicalData();
  const key = normalizeSentenceWord(word);
  if (new Set(data.retiredVocabulary.words).has(key)) return { phonetic: null, definition: null, partOfSpeech: null };
  const entry = ownDictionaryEntry(data.questDictionary.entries, key);
  const dictionaryDefinition = entry?.[1]?.split(/\n+/).slice(0, 4).join('；') || null;
  return {
    phonetic: selectLocalPhonetic(entry, lookupExactGhosunPhonetic(key)),
    definition: dictionaryDefinition || lookupQuestVocabularyDefinition(word).definition,
    partOfSpeech: entry?.[2] || null,
  };
}

export function lookupQuestVocabularyDefinition(word: string): { found: boolean; definition: string | null } {
  const data = getWebContentLexicalData();
  const key = normalizeSentenceWord(word);
  if (data.retiredVocabulary.words.includes(key)) return { found: false, definition: null };
  const entry = ownDictionaryEntry(data.questDictionary.entries, key);
  const definition = entry?.[1]
    ?.split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 4)
    .map((line) => line.replace(/^([a-z]{1,5})\.\s*/i, '').trim())
    .filter(Boolean)
    .join('；') || null;
  if (definition) return { found: true, definition };
  const fallbackDefinition = ownDictionaryEntry(data.definitionFallbacks.definitions, key);
  if (fallbackDefinition !== undefined && typeof fallbackDefinition !== 'string') {
    throw new Error(`「${key}」的补充释义格式错误，请检查词典内容包。`);
  }
  if (fallbackDefinition) return { found: true, definition: fallbackDefinition };
  if (!entry && data.definitionFallbacks.wordsWithoutDefinition.includes(key)) return { found: true, definition: null };
  return { found: Boolean(entry), definition: null };
}

export function selectedSentencePhrase(parts: ReturnType<typeof sentenceParts>, selectedPartIndexes: number[]) {
  if (selectedPartIndexes.length !== 2) return null;
  const [leftIndex, rightIndex] = [...selectedPartIndexes].sort((left, right) => left - right);
  const left = parts[leftIndex];
  const right = parts[rightIndex];
  if (!left?.word || !right?.word || !parts.slice(leftIndex + 1, rightIndex).every((part) => /^\s+$/.test(part.text))) return null;
  return `${left.word} ${right.word}`;
}

export function lookupSentencePhrase(phrase: string) {
  const entries = getWebContentLexicalData().phraseDictionary.entries;
  const normalized = phrase.replace(/’/g, "'").trim().toLowerCase().replace(/\s+/g, ' ');
  const entry = ownDictionaryEntry(entries, normalized);
  if (!entry) return null;
  return {
    phrase: normalized,
    phonetic: entry[0] || null,
    definition: entry[1]?.split(/\n+/).slice(0, 5).join('；') || null,
    partOfSpeech: entry[2] || null,
  };
}

export function sentenceCopyText(en: string, zh: string, mode: 'en' | 'zh' | 'both') {
  return (mode === 'both' ? [en.trim(), zh.trim()].filter(Boolean).join('\n') : mode === 'en' ? en : zh).trim();
}

export async function saveSelectedWords(words: string[], save: (word: string) => Promise<unknown>) {
  const pending = [...new Set(words.map(normalizeSentenceWord))];
  const failed: string[] = [];
  await Promise.all(Array.from({ length: Math.min(2, pending.length) }, async () => {
    while (pending.length) {
      const word = pending.shift()!;
      try { await save(word); } catch { failed.push(word); }
    }
  }));
  return failed;
}
