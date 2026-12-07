import { lookupWordFrequency } from './word-knowledge';

export const NEW_WORD_ORDERS = ['original', 'frequency', 'alphabetical', 'random'] as const;
export type NewWordOrder = typeof NEW_WORD_ORDERS[number];

type WordIdentity = { word: string; studyCardId: string };

function compareText(a: string, b: string) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function randomPosition(value: string) {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index++) {
    hash = Math.imul(hash ^ value.charCodeAt(index), 16777619);
  }
  return hash >>> 0;
}

export function createNewWordComparator(order: Exclude<NewWordOrder, 'original'>, seed: string) {
  const keys = new Map<string, { word: string; position: number }>();
  const keyFor = (card: WordIdentity) => {
    const cached = keys.get(card.studyCardId);
    if (cached) return cached;
    const word = card.word.normalize('NFKC').trim().toLowerCase();
    const rank = order === 'frequency' ? lookupWordFrequency(word)?.cocaRank : null;
    const position = order === 'random' ? randomPosition(`${seed}\0${card.studyCardId}`)
      : rank ?? Number.MAX_SAFE_INTEGER;
    const key = { word, position };
    keys.set(card.studyCardId, key);
    return key;
  };
  return (left: WordIdentity, right: WordIdentity) => {
    const a = keyFor(left);
    const b = keyFor(right);
    return a.position - b.position || compareText(a.word, b.word) || compareText(left.studyCardId, right.studyCardId);
  };
}
