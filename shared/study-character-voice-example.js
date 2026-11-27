// eslint-disable-next-line @typescript-eslint/no-require-imports
const { normalizeVocabularyWord, vocabularySurfaceForms } = require('./study-word-forms.js');

/**
 * @typedef {{ id: string, lines: ReadonlyArray<{ id: string, en: string, zh: string }> }} VoiceCharacter
 * @typedef {{ en: string, zh: string, characterId: string, lineId: string, tokens: ReadonlySet<string>, score: number }} IndexedVoiceLine
 */

/** @param {ReadonlyArray<VoiceCharacter>} entries @returns {Map<string, IndexedVoiceLine[]>} */
function buildCharacterVoiceTokenIndex(entries) {
  const index = new Map();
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
  return index;
}

/** @param {string} word @param {Map<string, IndexedVoiceLine[]>} indexedLines */
function matchCharacterVoiceExample(word, indexedLines) {
  const normalized = normalizeVocabularyWord(word).replace(/[^a-z0-9'-]+/g, ' ').trim();
  if (!normalized) return null;
  const surfaceForms = new Set(vocabularySurfaceForms(normalized));
  const escaped = normalized.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/'/g, "['’]").replace(/-/g, '[-‐‑‒–—−]');
  const wordBoundary = "A-Za-z0-9'‐‑‒–—−-";
  const exactPattern = new RegExp(`(^|[^${wordBoundary}])(${escaped})(?=$|[^${wordBoundary}])`, 'i');
  const candidates = new Map();
  for (const surface of surfaceForms) {
    for (const line of indexedLines.get(surface) ?? []) candidates.set(`${line.characterId}/${line.lineId}`, line);
  }
  let best = null;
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

exports.buildCharacterVoiceTokenIndex = buildCharacterVoiceTokenIndex;
exports.matchCharacterVoiceExample = matchCharacterVoiceExample;
