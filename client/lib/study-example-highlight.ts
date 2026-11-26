import { vocabularySurfaceForms } from '../../shared/study-word-forms.js';

export function normalizeClozeAnswer(value: string) {
  return value.trim().replace(/’/g, "'").toLowerCase();
}

// Only expand from the studied headword, never guess a shorter stem from a
// sentence token (e.g. "business" must not turn into the studied word "bus").
export function clozeWordForms(word: string): Set<string> {
  const forms = new Set([word]);
  if (!/^[a-z]{2,}$/.test(word)) return forms;
  const irregular: Record<string, string[]> = {
    be: ['am', 'is', 'are', 'was', 'were', 'been', 'being'], go: ['goes', 'went', 'gone', 'going'],
    have: ['has', 'had', 'having'], do: ['does', 'did', 'done', 'doing'],
    make: ['made', 'making'], take: ['took', 'taken', 'taking'], give: ['gave', 'given', 'giving'],
    find: ['found'], think: ['thought'], bring: ['brought'], buy: ['bought'],
    see: ['saw', 'seen', 'seeing'], say: ['said'], know: ['knew', 'known'],
    leave: ['left', 'leaving'], feel: ['felt'], keep: ['kept'], lose: ['lost', 'losing'],
    meet: ['met'], hold: ['held'], tell: ['told'], stand: ['stood'], understand: ['understood'],
    come: ['came', 'coming'], become: ['became', 'becoming'], run: ['ran', 'running'],
    write: ['wrote', 'written', 'writing'], speak: ['spoke', 'spoken'], choose: ['chose', 'chosen', 'choosing'],
  };
  for (const form of irregular[word] ?? []) forms.add(form);
  const consonantY = /[^aeiou]y$/.test(word);
  forms.add(consonantY ? `${word.slice(0, -1)}ies` : `${word}${/(s|sh|ch|x|z|o)$/.test(word) ? 'es' : 's'}`);
  if (irregular[word]) return forms;
  const doubled = word.length <= 5 && /[^aeiou][aeiou][^aeiouwxy]$/.test(word) && !['open', 'visit', 'edit'].includes(word);
  forms.add(consonantY ? `${word.slice(0, -1)}ied` : /e$/.test(word) ? `${word}d` : `${word}${doubled ? word.at(-1) : ''}ed`);
  forms.add(/ie$/.test(word) ? `${word.slice(0, -2)}ying` : /[^aeiou]e$/.test(word) && !/(ee|ye|oe)$/.test(word) ? `${word.slice(0, -1)}ing` : `${word}${doubled ? word.at(-1) : ''}ing`);
  return forms;
}

export function splitStudyExampleHighlight(text: string, word: string) {
  const term = normalizeClozeAnswer(word);
  if (!term) return [{ text, highlighted: false }];
  const forms = clozeWordForms(term);
  if (/^[a-z]+(?:'[a-z]+)?$/.test(term)) {
    for (const form of vocabularySurfaceForms(term)) forms.add(form);
  }
  const escaped = [...forms].sort((left, right) => right.length - left.length).map((form) => form.replace(/[.*+?${}()|[\]\\]/g, '\\$&').replace(/'/g, "['’]"));
  const pattern = new RegExp('(^|[^A-Za-z0-9])(' + escaped.join('|') + ')(?![A-Za-z0-9])', 'gi');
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
