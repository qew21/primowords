/** Missing pronunciation is valid optional content; labels/encoding debris are not IPA. */
function normalizePhonetic(value) {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!text || /[\\<>�]/.test(text) || /^(?:n\/a|none|null|undefined)$/i.test(text)) return null;
  const withoutLabels = text.replace(/\b(?:BrE|NAmE|AmE|US|UK|IPA|DJ)\b/gi, '');
  return /[A-Za-z\u00c0-\u02af\u0370-\u03ff\u04d9]/u.test(withoutLabels) ? text : null;
}

exports.normalizePhonetic = normalizePhonetic;

/** Both study cards and lookup panels must use the same exact-word sources. */
function selectLocalPhonetic(entry, exactWordPhonetic) {
  return entry && entry[3] === 'oald10'
    ? normalizePhonetic(entry[0])
    : normalizePhonetic(exactWordPhonetic) || normalizePhonetic(entry && entry[0]);
}

exports.selectLocalPhonetic = selectLocalPhonetic;
