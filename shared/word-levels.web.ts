import { getWebContentLexicalData } from '../client/lib/web-content-study-data';
import type { WordLevel } from './preferences';

const levelNames: WordLevel[] = ['junior', 'senior', 'cet', 'cet6', 'postgrad', 'toefl', 'ielts', 'coca_20000'];
const sourceNames: Record<WordLevel, keyof ReturnType<typeof getWebContentLexicalData>['wordLevels']> = {
  junior: 'junior',
  senior: 'senior',
  cet: 'cet',
  cet6: 'cet6',
  postgrad: 'postgrad',
  toefl: 'toefl',
  ielts: 'ielts',
  coca_20000: 'coca20000',
};

let cached: Record<WordLevel, Set<string>> | null = null;

function getWordsByLevel(): Record<WordLevel, Set<string>> {
  if (cached) return cached;
  const data = getWebContentLexicalData().wordLevels;
  const used = new Set<string>();
  const levels = {} as Record<WordLevel, Set<string>>;
  for (const level of levelNames) {
    const values = data[sourceNames[level]];
    if (!Array.isArray(values)) throw new Error(`内容包中的单词等级目录缺少 ${level}，请重新部署匹配的数据包。`);
    const words = new Set<string>();
    for (const value of values) {
      if (typeof value !== 'string' || !value.trim()) throw new Error(`内容包中的单词等级目录 ${level} 存在无效词条。`);
      if (used.has(value)) continue;
      used.add(value);
      words.add(value);
    }
    levels[level] = words;
  }
  cached = levels;
  return levels;
}

export function wordMatchesLevel(word: string, level: WordLevel) {
  const vocabulary = getWordsByLevel()[level];
  const exact = word.trim().toLowerCase();
  if (vocabulary.has(exact)) return true;
  const normalized = word.toLowerCase().replace(/^[^a-z]+|[^a-z]+$/g, '');
  return vocabulary.has(normalized);
}

export function wordsForLevel(level: WordLevel) {
  return [...getWordsByLevel()[level]];
}

export function wordsForLevels(levels: readonly WordLevel[]) {
  const wordsByLevel = getWordsByLevel();
  return [...new Set(levels.flatMap((level) => [...wordsByLevel[level]]))];
}

export const wordLevelCounts = Object.defineProperties({}, Object.fromEntries([
  ...levelNames.map((level) => [level, { enumerable: true, get: () => getWordsByLevel()[level].size }]),
  ['coca20000', { enumerable: true, get: () => getWordsByLevel().coca_20000.size }],
])).valueOf() as Record<WordLevel | 'coca20000', number>;

export function levelsForWord(word: string): WordLevel[] {
  return levelNames.filter((level) => wordMatchesLevel(word, level));
}
