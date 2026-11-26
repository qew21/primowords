/** @param {string} word */
function vocabularySurfaceForms(word) {
  const normalized = word.toLocaleLowerCase();
  const forms = new Set([normalized]);
  if (normalized.length < 3) return forms;
  for (const suffix of ['s', 'es', "'s", 'ed', 'ing']) forms.add(`${normalized}${suffix}`);
  if (normalized.endsWith('e')) {
    forms.add(`${normalized}d`);
    forms.add(`${normalized.slice(0, -1)}ing`);
  }
  if (/[^aeiou]y$/.test(normalized)) {
    forms.add(`${normalized.slice(0, -1)}ies`);
    forms.add(`${normalized.slice(0, -1)}ied`);
  }
  if (/[aeiou][bcdfghjklmnpqrstvwxyz]$/.test(normalized)) {
    forms.add(`${normalized}${normalized.slice(-1)}ed`);
    forms.add(`${normalized}${normalized.slice(-1)}ing`);
  }
  return forms;
}

exports.vocabularySurfaceForms = vocabularySurfaceForms;
