import { getWebContentLexicalData } from '../client/lib/web-content-study-data';

type GhosunEntry = { phonetic?: string; etyma?: [string, string, string, string, number][] };

function normalize(word: string) {
  return word.trim().replace(/’/g, "'").toLowerCase();
}

function entries() {
  return getWebContentLexicalData().ghosun.entries;
}

export function lookupExactGhosunPhonetic(word: string) {
  return entries()[normalize(word)]?.phonetic ?? null;
}

export function canonicalKnowledgeWord(value: string) {
  const normalized = normalize(value);
  if (!normalized) return normalized;
  const dictionary = entries();
  const candidates: string[] = [];
  const add = (candidate: string) => { if (candidate && !candidates.includes(candidate)) candidates.push(candidate); };
  if (normalized.endsWith('ies') && normalized.length > 4) add(`${normalized.slice(0, -3)}y`);
  if (normalized.endsWith('ing') && normalized.length > 5) {
    let stem = normalized.slice(0, -3);
    if (/([b-df-hj-np-tv-z])\1$/.test(stem)) stem = stem.slice(0, -1);
    add(stem); add(`${stem}e`);
  }
  if (normalized.endsWith('ed') && normalized.length > 4) {
    let stem = normalized.slice(0, -2);
    if (/([b-df-hj-np-tv-z])\1$/.test(stem)) stem = stem.slice(0, -1);
    add(stem); add(`${stem}e`);
  }
  if (normalized.endsWith('es') && normalized.length > 4) add(normalized.slice(0, -2));
  if (normalized.endsWith('s') && normalized.length > 3 && !/(ss|us|is)$/.test(normalized)) add(normalized.slice(0, -1));
  add(normalized);
  return candidates.find((candidate) => dictionary[candidate]) ?? normalized;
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
  return knowledgeFromEntry(entries()[canonicalKnowledgeWord(word)]);
}

export function lookupExactGhosunKnowledge(word: string) {
  return knowledgeFromEntry(entries()[normalize(word)]);
}
