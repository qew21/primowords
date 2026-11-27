import type { CharacterVoice } from '../types/genshin';
import { normalizeVocabularyWord, vocabularySurfaceForms } from '../../shared/study-word-forms.js';
import { getLoadedLocalCharacterVoiceCatalog, loadLocalCharacterVoiceCatalog } from './web-content-voice-data.web';

export type LocalCharacterVoiceExample = {
  en: string;
  zh: string;
  characterId: string;
  lineId: string;
  exactHeadword?: boolean;
};

type IndexedVoiceLine = {
  en: string;
  zh: string;
  characterId: string;
  lineId: string;
  tokens: ReadonlySet<string>;
  score: number;
};
let voiceLinesByToken: Map<string, IndexedVoiceLine[]> | null = null;

export async function initializeCharacterVoiceCatalog() {
  await loadLocalCharacterVoiceCatalog();
  voiceLinesByToken = null;
}

function getVoiceLinesByToken() {
  if (voiceLinesByToken) return voiceLinesByToken;
  const entries = getLoadedLocalCharacterVoiceCatalog();
  if (!entries) return null;
  const index = new Map<string, IndexedVoiceLine[]>();
  for (const character of entries) {
    for (const line of character.lines) {
      const tokens = new Set((line.en.match(/[A-Za-z0-9]+(?:['’][A-Za-z0-9]+|[-‐‑‒–—−][A-Za-z0-9]+)*/g) ?? [])
        .map(normalizeVocabularyWord));
      const wordCount = line.en.match(/\b[A-Za-z]+(?:[-‐‑‒–—−][A-Za-z]+)*\b/g)?.length ?? 0;
      const score = (wordCount >= 6 && wordCount <= 22 ? 3 : 1) - Math.max(0, wordCount - 22) * 0.05;
      const indexedLine = { en: line.en, zh: line.zh, characterId: character.id, lineId: line.id, tokens, score };
      for (const token of tokens) {
        const lines = index.get(token) ?? [];
        lines.push(indexedLine);
        index.set(token, lines);
      }
    }
  }
  voiceLinesByToken = index;
  return index;
}

export function findBestLocalCharacterVoiceExample(word: string): LocalCharacterVoiceExample | null {
  const normalized = normalizeVocabularyWord(word).replace(/[^a-z0-9'-]+/g, ' ').trim();
  if (!normalized) return null;
  const indexedLines = getVoiceLinesByToken();
  if (!indexedLines) return null;
  const surfaceForms = new Set(vocabularySurfaceForms(normalized));
  const escaped = normalized.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/'/g, "['’]").replace(/-/g, '[-‐‑‒–—−]');
  const wordBoundary = "A-Za-z0-9'‐‑‒–—−-";
  const exactPattern = new RegExp(`(^|[^${wordBoundary}])(${escaped})(?=$|[^${wordBoundary}])`, 'i');
  const candidates = new Map<string, IndexedVoiceLine>();
  for (const surface of surfaceForms) {
    for (const line of indexedLines.get(surface) ?? []) candidates.set(`${line.characterId}/${line.lineId}`, line);
  }
  let best: (LocalCharacterVoiceExample & { score: number }) | null = null;
  for (const line of candidates.values()) {
    const exactHeadword = line.tokens.has(normalized) || exactPattern.test(line.en);
    if (!exactHeadword && ![...surfaceForms].some((surface) => line.tokens.has(surface))) continue;
    if (!best || Number(exactHeadword) > Number(best.exactHeadword)
      || (exactHeadword === best.exactHeadword && line.score > best.score)) {
      best = { en: line.en, zh: line.zh, characterId: line.characterId, lineId: line.lineId, exactHeadword, score: line.score };
    }
  }
  if (!best) return null;
  return { en: best.en, zh: best.zh, characterId: best.characterId, lineId: best.lineId, exactHeadword: best.exactHeadword };
}

export const findBundledStudyCharacterVoiceExample = findBestLocalCharacterVoiceExample;

export function getLocalCharacterVoiceWords(vocabularyHeadwords: Iterable<string> = []): ReadonlySet<string> {
  const indexedLines = getVoiceLinesByToken();
  if (!indexedLines) return new Set<string>();
  const matchingWords = new Set(indexedLines.keys());
  const headwordsBySurface = new Map<string, string[]>();
  for (const rawHeadword of vocabularyHeadwords) {
    const headword = normalizeVocabularyWord(rawHeadword);
    if (!headword) continue;
    for (const surface of vocabularySurfaceForms(headword)) {
      const headwords = headwordsBySurface.get(surface) ?? [];
      headwords.push(headword);
      headwordsBySurface.set(surface, headwords);
    }
  }
  for (const token of indexedLines.keys()) {
    for (const headword of headwordsBySurface.get(token) ?? []) matchingWords.add(headword);
  }
  return matchingWords;
}

export async function readLocalCharacterVoice(characterId: string): Promise<CharacterVoice | null> {
  const entries = await loadLocalCharacterVoiceCatalog();
  return entries.find((entry) => entry.id === characterId) ?? null;
}

export function lookupLocalCharacterVoiceName(characterId: string): string | null {
  const character = getLoadedLocalCharacterVoiceCatalog()?.find((entry) => entry.id === characterId);
  return character?.name.zh || character?.name.en || null;
}
