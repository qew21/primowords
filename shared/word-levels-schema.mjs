export const WORD_LEVEL_MEMBERSHIP = Object.freeze({
  junior: 'junior',
  senior: 'senior',
  cet: 'cet',
  cet6: 'cet6',
  postgrad: 'postgrad',
  toefl: 'toefl',
  ielts: 'ielts',
  coca20000: 'coca_20000',
});

export function validateWordLevelData(data, source = 'shared/word-levels.generated.json') {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new TypeError(`${source} must contain an object of word-level arrays`);
  }

  for (const key of Object.keys(WORD_LEVEL_MEMBERSHIP)) {
    const words = data[key];
    if (!Array.isArray(words) || words.length === 0) {
      throw new TypeError(`${source}: "${key}" must be a non-empty array`);
    }
    if (words.some((word) => typeof word !== 'string' || word.trim() === '')) {
      throw new TypeError(`${source}: "${key}" must contain only non-empty strings`);
    }
  }

  return data;
}
