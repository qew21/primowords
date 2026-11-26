const aliases = Object.freeze({
  reservior: 'reservoir',
  datebase: 'database',
  eletricity: 'electricity',
  lvory: 'ivory',
  merchandis: 'merchandise',
  misinterprete: 'misinterpret',
  relinguish: 'relinquish',
  resum: 'resume',
  sargeant: 'sergeant',
  behavious: 'behaviour',
  questionaire: 'questionnaire',
  soyabean: 'soybean',
  rusia: 'russia',
  underly: 'underlie',
  groa: 'groan',
  gy: 'guy',
  hur: 'hurry',
  netherland: 'netherlands',
  'bottle-neck': 'bottleneck',
  'make-shift': 'makeshift',
  dr: 'doctor',
  baykal: 'baikal',
  'hold-up': 'hold up',
});

const excluded = new Set(['adj']);

export function canonicalizeVocabularyHeadword(value) {
  const word = String(value ?? '').toLowerCase().trim().replace(/\s+/g, ' ');
  if (!word || excluded.has(word)) return null;
  return aliases[word] ?? word;
}

export function canonicalizeVocabularyWords(values) {
  return [...new Set(Array.from(values ?? [], canonicalizeVocabularyHeadword).filter(Boolean))];
}
