export const WORD_LEVELS = ['junior', 'senior', 'cet', 'cet6', 'postgrad', 'ielts', 'toefl', 'coca_20000'] as const;
export type WordLevel = (typeof WORD_LEVELS)[number];
export type WordLevelSelection = readonly WordLevel[];

export const PHRASE_LEVEL_ONE = 'genshin_phrase_one' as const;
export const PHRASE_LEVEL_TWO = 'genshin_phrase_two' as const;
/** Legacy draft preference used by an unreleased phrase-only selector. */
export const LEGACY_PHRASE_LEVEL = 'phrases' as const;
export const PHRASE_LEVELS = [PHRASE_LEVEL_ONE, PHRASE_LEVEL_TWO] as const;
export type PhraseStudyLevel = (typeof PHRASE_LEVELS)[number];
export const STUDY_LEVELS = [...WORD_LEVELS, ...PHRASE_LEVELS] as const;
export type StudyLevel = (typeof STUDY_LEVELS)[number];
export type StudyLevelSelection = readonly StudyLevel[];

export const APP_LOCALES = ['zh', 'en'] as const;
export type AppLocale = (typeof APP_LOCALES)[number];

export const DEFAULT_WORD_LEVEL: WordLevel = 'toefl';
export const DEFAULT_WORD_LEVELS: WordLevelSelection = ['toefl'];
/** Value used by clients released before TOEFL and IELTS were split. */
export const LEGACY_COMBINED_WORD_LEVEL = 'toefl_ielts' as const;
export const DEFAULT_APP_LOCALE: AppLocale = 'zh';

export const WORD_LEVEL_LABELS: Record<WordLevel, { zh: string; en: string }> = {
  junior: { zh: '初中', en: 'Junior high' },
  senior: { zh: '高中', en: 'Senior high' },
  cet: { zh: '四级', en: 'CET-4' },
  cet6: { zh: '六级', en: 'CET-6' },
  postgrad: { zh: '考研', en: 'Postgraduate' },
  toefl: { zh: '托福', en: 'TOEFL' },
  ielts: { zh: '雅思', en: 'IELTS' },
  coca_20000: { zh: 'COCA 20000', en: 'COCA 20000' },
};

export const STUDY_LEVEL_LABELS: Record<StudyLevel, { zh: string; en: string }> = {
  ...WORD_LEVEL_LABELS,
  [PHRASE_LEVEL_ONE]: { zh: '原神词组一', en: 'Genshin Phrases I' },
  [PHRASE_LEVEL_TWO]: { zh: '原神词组二', en: 'Genshin Phrases II' },
};

export function isWordLevel(value: unknown): value is WordLevel {
  return typeof value === 'string' && WORD_LEVELS.includes(value as WordLevel);
}

export function normalizeWordLevels(value: unknown): WordLevel[] {
  if (Array.isArray(value)) {
    const levels = WORD_LEVELS.filter((level) => value.includes(level));
    return levels.length ? levels : [...DEFAULT_WORD_LEVELS];
  }
  if (isWordLevel(value)) return [value];
  // The pre-split value represented the old default pool. Keep new installs
  // and migrated preferences on the simpler TOEFL default.
  if (value === LEGACY_COMBINED_WORD_LEVEL) return ['toefl'];
  return [...DEFAULT_WORD_LEVELS];
}

export function normalizeStudyLevels(value: unknown): StudyLevel[] {
  if (Array.isArray(value)) {
    const levels = STUDY_LEVELS.filter((level) => value.includes(level));
    // Preserve preferences written by the unreleased high-only phrase draft.
    if (value.includes(LEGACY_PHRASE_LEVEL) && !levels.includes(PHRASE_LEVEL_ONE)) levels.push(PHRASE_LEVEL_ONE);
    return levels.length ? levels : [...DEFAULT_WORD_LEVELS];
  }
  if (isWordLevel(value)) return [value];
  if (value === LEGACY_PHRASE_LEVEL) return [PHRASE_LEVEL_ONE];
  if (value === LEGACY_COMBINED_WORD_LEVEL) return ['toefl'];
  return [...DEFAULT_WORD_LEVELS];
}

export function wordLevelsFromStudyLevels(value: unknown): WordLevel[] {
  if (!Array.isArray(value)) return normalizeWordLevels(value);
  return WORD_LEVELS.filter((level) => value.includes(level));
}

export function isLegacyWordLevel(value: unknown): value is typeof LEGACY_COMBINED_WORD_LEVEL {
  return value === LEGACY_COMBINED_WORD_LEVEL;
}

export function isAppLocale(value: unknown): value is AppLocale {
  return typeof value === 'string' && APP_LOCALES.includes(value as AppLocale);
}
