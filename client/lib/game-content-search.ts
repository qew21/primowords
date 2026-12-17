import archive from '../../shared/archive-categories.json';
import type { GameSettingCategoryCode, GameSettingEntry, GameSettingText } from '../types/genshin';
import { isCjkSearchTerm, questSearchTermVariants } from './quest-search';
import { normalizeVocabularyWord } from '../../shared/study-word-forms.js';
import { stripQuestRuby } from './quest-text-format';

export const GAME_SETTING_LABELS: Record<GameSettingCategoryCode, string> = {
  characters: '角色语音', npcs: 'NPC', skills: '技能与天赋', equipment: '武器',
  ...Object.fromEntries(Object.entries(archive).map(([k,v])=>[k,v[0]])) as Record<keyof typeof archive,string>,
    books: '图书', documents: '文书', sceneTexts: '场景文本', interactions: '世界交互', system: '系统界面',
};

export function normalizeContentSearch(value: string) {
  return normalizeVocabularyWord(value).replace(/[^\p{L}\p{N}'-]+/gu, ' ').trim();
}

// Keep offsets into the original text so punctuation and collapsed spaces do
// not move the highlight or the reader's destination away from the match.
export function contentSearchPattern(query: string): RegExp | null {
  const normalizedQuery = normalizeContentSearch(query);
  if (!normalizedQuery) return null;
  const cjkQuery = isCjkSearchTerm(normalizedQuery);
  const pattern = normalizedQuery.split(' ').map((word) => {
    const variants = cjkQuery ? [word] : questSearchTermVariants(word);
    const alternatives = [...variants]
      .sort((left, right) => right.length - left.length)
      .map((variant) => variant.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/'/g, "['’]").replace(/-/g, '[-‐‑‒–—−]'));
    return `(?:${alternatives.join('|')})`;
  }).join("[^\\p{L}\\p{N}'-]+");
  return cjkQuery
    ? new RegExp(`(${pattern})`, 'iu')
    : new RegExp(`(^|[^\\p{L}\\p{N}'-])(${pattern})(?=$|[^\\p{L}\\p{N}'-])`, 'iu');
}

export function contentSearchRange(value: string, query: string): [number, number] | null {
  const cjkQuery = isCjkSearchTerm(normalizeContentSearch(query));
  const match = contentSearchPattern(query)?.exec(value);
  if (!match) return null;
  const prefixLength = cjkQuery ? 0 : match[1].length;
  const matchedText = cjkQuery ? match[1] : match[2];
  const start = match.index + prefixLength;
  return [start, start + matchedText.length];
}

export function contentSearchSnippet(value: string, query: string, limit = 150) {
  const compact = stripQuestRuby(value).replace(/\s+/g, ' ').trim();
  const range = contentSearchRange(compact, query);
  if (compact.length <= limit) return compact;
  const start = Math.max(0, (range?.[0] ?? 0) - 40);
  const end = Math.min(compact.length, Math.max(start + limit, range?.[1] ?? 0));
  return `${start ? '…' : ''}${compact.slice(start, end)}${end < compact.length ? '…' : ''}`;
}

export function settingSearchMatch(entry: GameSettingEntry, texts: GameSettingText[], query: string): GameSettingEntry['searchMatch'] {
  if (contentSearchRange(entry.en, query) || contentSearchRange(entry.zh, query)) {
    return { query, field: 'title', en: entry.en, zh: entry.zh };
  }
  const english = texts.find((text) => text.language === 'EN' && contentSearchRange(text.content, query));
  const chinese = texts.find((text) => text.language === 'CHS' && contentSearchRange(text.content, query));
  if (english || chinese) return {
    query, field: 'content',
    ...(english ? { en: contentSearchSnippet(english.content, query) } : {}),
    ...(chinese ? { zh: contentSearchSnippet(chinese.content, query) } : {}),
  };
  return { query, field: 'metadata', zh: [entry.kind, entry.meta].filter(Boolean).join(' · ') };
}
