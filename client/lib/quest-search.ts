export function questSearchTermVariants(term: string) {
  const variants = new Set([term]);
  if (!/^[a-z]{3,}$/i.test(term)) return [...variants];

  const stems = new Set<string>();
  const addStem = (stem: string) => {
    if (stem.length >= 3) stems.add(stem);
  };
  const undouble = (stem: string) => /([^aeiou])\1$/i.test(stem) ? stem.slice(0, -1) : stem;
  const isSimpleConsonantVowelConsonant = (word: string) => word.length <= 5
    && /^[^aeiou][aeiou][^aeiouwxy]$/i.test(word.slice(-3))
    && !['edit', 'open', 'visit'].includes(word);

  // Reduce inflected input to likely base forms so searches work in either
  // direction: "endow" finds "endowed", and "endowed" finds "endow".
  if (/[^aeiou]ies$/i.test(term)) addStem(`${term.slice(0, -3)}y`);
  else if (/ies$/i.test(term)) addStem(term.slice(0, -1));
  else if (/[^aeiou]ied$/i.test(term)) addStem(`${term.slice(0, -3)}y`);
  else if (/(ches|shes|sses|xes|zes|oes)$/i.test(term)) addStem(term.slice(0, -2));
  else if (/s$/i.test(term) && !/ss$/i.test(term)) addStem(term.slice(0, -1));
  if (/ing$/i.test(term)) {
    const stem = term.slice(0, -3);
    addStem(stem);
    addStem(undouble(stem));
    if (/[^aeiouwxy]$/i.test(stem) && stem === undouble(stem)) addStem(`${stem}e`);
    if (/ying$/i.test(term)) addStem(`${term.slice(0, -4)}ie`);
  }
  if (/ed$/i.test(term)) {
    const stem = term.slice(0, -2);
    addStem(stem);
    addStem(undouble(stem));
    if (isSimpleConsonantVowelConsonant(stem)) addStem(`${stem}e`);
  }
  if (!stems.size) stems.add(term);

  for (const stem of stems) {
    if (stem.length < 3) continue;
    if (/[^aeiou]y$/i.test(stem)) variants.add(`${stem.slice(0, -1)}ies`);
    else if (/(ch|sh|s|x|z|o)$/i.test(stem)) variants.add(`${stem}es`);
    else variants.add(`${stem}s`);

    if (/[^aeiou]y$/i.test(stem)) variants.add(`${stem.slice(0, -1)}ied`);
    else if (/e$/i.test(stem)) variants.add(`${stem}d`);
    else if (isSimpleConsonantVowelConsonant(stem)) variants.add(`${stem}${stem.slice(-1)}ed`);
    else variants.add(`${stem}ed`);

    if (/ie$/i.test(stem)) variants.add(`${stem.slice(0, -2)}ying`);
    else if (/[^aeiou]e$/i.test(stem) && !/(ee|ye|oe)$/i.test(stem)) variants.add(`${stem.slice(0, -1)}ing`);
    else if (isSimpleConsonantVowelConsonant(stem)) variants.add(`${stem}${stem.slice(-1)}ing`);
    else variants.add(`${stem}ing`);
  }
  return [...variants];
}

export function questSearchTermGroups(query: string) {
  return query.split(/\s+/).filter(Boolean).map(questSearchTermVariants);
}

export function questSearchTerms(query: string) {
  return query.split(/\s+/).filter(Boolean);
}

export function isCjkSearchTerm(term: string) {
  return /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(term);
}

export function matchesQuestSearchText(value: string, query: string) {
  const normalizedValue = value.toLocaleLowerCase().replace(/[^\p{L}\p{N}']+/gu, ' ').trim();
  const normalizedQuery = query.toLocaleLowerCase().replace(/[^\p{L}\p{N}']+/gu, ' ').trim();
  if (!normalizedQuery) return false;
  if (isCjkSearchTerm(normalizedQuery)) return normalizedValue.includes(normalizedQuery);
  if (!normalizedQuery.includes(' ')) {
    const valueTerms = new Set(normalizedValue.split(/\s+/).filter(Boolean));
    return questSearchTermVariants(normalizedQuery).some((variant) => valueTerms.has(variant));
  }
  return normalizedValue.includes(normalizedQuery);
}

export function findQuestSearchMatchIndex(value: string, query: string) {
  const normalizedValue = value.toLocaleLowerCase().replace(/[^\p{L}\p{N}']+/gu, ' ').trim();
  const normalizedQuery = query.toLocaleLowerCase().replace(/[^\p{L}\p{N}']+/gu, ' ').trim();
  if (!normalizedQuery) return -1;
  const normalizedIndex = normalizedValue.indexOf(normalizedQuery);
  if (normalizedIndex < 0) return -1;

  // For ordinary text snippets normalization preserves positions until the
  // match. Account for punctuation collapsing to spaces before the phrase.
  const exactIndex = value.toLocaleLowerCase().indexOf(query.toLocaleLowerCase());
  return exactIndex >= 0 ? exactIndex : 0;
}
