const lastSearch = new WeakMap<object, { key: string; result: unknown[] }>();
const initialsByCatalog = new WeakMap<object, string[]>();

function initialForWord(word: string) {
  const first = [...word.trim()][0]?.toUpperCase() ?? '';
  return /^[A-Z]$/.test(first) ? first : '#';
}

export function getVocabularyInitials<T extends { word: string }>(entries: T[]): string[] {
  const cached = initialsByCatalog.get(entries);
  if (cached) return cached;
  const initials = new Set(entries.map((entry) => initialForWord(entry.word)));
  const result = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].filter((letter) => initials.has(letter));
  if (initials.has('#')) result.push('#');
  initialsByCatalog.set(entries, result);
  return result;
}

/** Filters the current catalog before paging and reuses the result across pages. */
export function filterVocabularyEntries<T extends { word: string; searchText?: string }>(
  entries: T[],
  query: string,
  initialLetter: string | null = null,
  exactFirst = false,
): T[] {
  const normalizedQuery = query.trim().toLowerCase();
  const normalizedInitial = initialLetter?.toUpperCase() ?? null;
  if (!normalizedQuery && !normalizedInitial) return entries;

  const key = `${exactFirst}:${normalizedQuery}\u0000${normalizedInitial ?? ''}`;
  const cached = lastSearch.get(entries);
  if (cached?.key === key) return cached.result as T[];

  const result = entries.filter((entry) =>
    (!normalizedQuery || (entry.searchText ?? entry.word.toLowerCase()).includes(normalizedQuery))
    && (!normalizedInitial || initialForWord(entry.word) === normalizedInitial),
  );
  // Only reorder the filtered copy, never the cached source catalog.
  if (exactFirst && normalizedQuery) {
    const exact = result.findIndex(entry => entry.word.toLowerCase() === normalizedQuery);
    if (exact > 0) result.unshift(...result.splice(exact, 1));
  }
  lastSearch.set(entries, { key, result });
  return result;
}

/** The study catalog excludes dictionary-only words. Read a single exact
 * definition without enumerating the dictionary or assigning a study level. */
export function searchLookupCatalog<T extends { word: string; searchText?: string }>(
  catalog: T[], query: string, initial: string | null, kind: 'word' | 'phrase',
  definitionFor: (word: string) => string | null,
): Array<T | { word: string; level: null; definition: string; phraseId?: never; phraseStudyItem?: never }> {
  const matches = filterVocabularyEntries(catalog, query, initial, true);
  const word = query.trim().toLowerCase();
  if (kind !== 'word' || initial || !word || matches[0]?.word.toLowerCase() === word) return matches;
  const definition = definitionFor(word);
  return definition === null ? matches : [{ word, definition, level: null }, ...matches];
}
