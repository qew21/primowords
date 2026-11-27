const lastSearch = new WeakMap<object, { key: string; result: unknown[] }>();
const initialsByCatalog = new WeakMap<object, string[]>();

function initialForWord(word: string) {
  const first = [...word.trim()][0]?.toLocaleUpperCase() ?? '';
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
): T[] {
  const normalizedQuery = query.trim().toLocaleLowerCase();
  const normalizedInitial = initialLetter?.toLocaleUpperCase() ?? null;
  if (!normalizedQuery && !normalizedInitial) return entries;

  const key = `${normalizedQuery}\u0000${normalizedInitial ?? ''}`;
  const cached = lastSearch.get(entries);
  if (cached?.key === key) return cached.result as T[];

  const result = entries.filter((entry) =>
    (!normalizedQuery || (entry.searchText ?? entry.word.toLocaleLowerCase()).includes(normalizedQuery))
    && (!normalizedInitial || initialForWord(entry.word) === normalizedInitial),
  );
  lastSearch.set(entries, { key, result });
  return result;
}
