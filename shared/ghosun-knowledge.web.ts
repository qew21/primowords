import { getWebContentLexicalData } from '../client/lib/web-content-study-data';
import { assertWordFormIndexRevision, resolveWordFormHeadword } from './study-word-forms.js';

type GhosunEntry = { phonetic?: string; etyma?: [string, string, string, string, number][] };

function normalize(word: string) {
  return word.trim().replace(/’/g, "'").toLowerCase();
}

function entries() {
  const dictionary = getWebContentLexicalData().ghosun;
  assertWordFormIndexRevision(dictionary.revision);
  return dictionary.entries;
}

function ownEntry(key: string): GhosunEntry | undefined {
  const data = entries();
  return Object.hasOwn(data, key) ? data[key] : undefined;
}

export function lookupExactGhosunPhonetic(word: string) {
  return ownEntry(normalize(word))?.phonetic ?? null;
}

export function canonicalKnowledgeWord(value: string) {
  const normalized = normalize(value);
  return resolveWordFormHeadword(normalized, entries());
}

function knowledgeFromEntry(entry: GhosunEntry | undefined) {
  const seenNotes = new Set<string>();
  const learningNotes = (entry?.etyma ?? []).flatMap(([, etyma, meaning, type]) => {
    const note = `${type} ${etyma}：${meaning}`;
    const key = note.trim().replace(/\s+/g, ' ').toLocaleLowerCase();
    if (!key || seenNotes.has(key)) return [];
    seenNotes.add(key);
    return [note];
  });
  return { phonetic: entry?.phonetic || null, learningNotes };
}

export function lookupGhosunKnowledge(word: string) {
  return knowledgeFromEntry(ownEntry(canonicalKnowledgeWord(word)));
}

export function lookupExactGhosunKnowledge(word: string) {
  return knowledgeFromEntry(ownEntry(normalize(word)));
}
