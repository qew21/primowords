import { normalizeSearch } from './quest-search.js';

export function searchSnippet(value, query, limit = 150) {
  const source = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (source.length <= limit) return source;
  const normalizedChars = [];
  const sourceOffsets = [];
  let rawOffset = 0;
  for (const character of source) {
    if (/[\p{L}\p{N}']/u.test(character)) {
      const lowered = character.toLocaleLowerCase();
      for (const item of lowered) {
        normalizedChars.push(item);
        sourceOffsets.push(rawOffset);
      }
    } else if (normalizedChars.length && normalizedChars.at(-1) !== ' ') {
      normalizedChars.push(' ');
      sourceOffsets.push(rawOffset);
    }
    rawOffset += character.length;
  }
  const normalized = normalizeSearch(query);
  const index = normalizedChars.join('').indexOf(normalized);
  const rawIndex = index < 0 ? 0 : sourceOffsets[index];
  const start = Math.max(0, rawIndex - Math.floor(limit / 3));
  const end = Math.min(source.length, start + limit);
  return `${start ? '…' : ''}${source.slice(start, end)}${end < source.length ? '…' : ''}`;
}
