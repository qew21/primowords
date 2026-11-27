import { normalizeVocabularyWord, vocabularySurfaceForms } from '../../shared/study-word-forms.js';

export function normalizeClozeAnswer(value: string) {
  return normalizeVocabularyWord(value);
}

export function clozeWordForms(word: string): Set<string> {
  return vocabularySurfaceForms(word);
}

export function splitStudyExampleHighlight(text: string, word: string) {
  const term = normalizeClozeAnswer(word);
  if (!term) return [{ text, highlighted: false }];
  const forms = clozeWordForms(term);
  const escaped = [...forms].sort((left, right) => right.length - left.length)
    .map((form) => form.replace(/[.*+?${}()|[\]\\]/g, '\\$&').replace(/'/g, "['’]").replace(/-/g, '[-‐‑‒–—−]'));
  const pattern = new RegExp("(^|[^A-Za-z0-9'‐‑‒–—−-])(" + escaped.join('|') + ")(?=$|[^A-Za-z0-9'‐‑‒–—−-])", 'gi');
  const parts: Array<{ text: string; highlighted: boolean }> = [];
  let start = 0;
  for (const match of text.matchAll(pattern)) {
    const highlightStart = match.index + match[1].length;
    if (highlightStart > start) parts.push({ text: text.slice(start, highlightStart), highlighted: false });
    parts.push({ text: match[2], highlighted: true });
    start = highlightStart + match[2].length;
  }
  if (start < text.length) parts.push({ text: text.slice(start), highlighted: false });
  return parts;
}
