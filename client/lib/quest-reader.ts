import type { QuestDetail } from '../types/genshin';
import type { VoiceLanguagePreference } from './voice-preferences';

export type QuestReaderSection = 'dialogue' | 'steps';
export type QuestWordTarget = { section: QuestReaderSection; index: number };
export type QuestReaderLanguage = 'en' | 'zh' | 'both' | 'ja' | 'none';
export const QUEST_READER_LANGUAGE_KEY = 'questReaderLanguage';

export function getQuestDialogId(item: QuestDetail['dialogue'][number]) {
  const fallback = String(item.id).split('-').pop();
  const dialogId = Number(item.dialogId ?? fallback);
  return Number.isSafeInteger(dialogId) && dialogId > 0 ? dialogId : null;
}

export type ReaderLayoutAnchorState = {
  y: number;
  scroll: number;
  attempts: number;
  // Captured in window coordinates before a language switch. Content offsets
  // are not stable while FlatList virtualizes and remeasures rows.
  screenY?: number;
  screenMeasurePending?: boolean;
};

export function anchorRestoreOffset(
  anchor: ReaderLayoutAnchorState,
  nextY: number,
  maximumOffset: number | null,
) {
  const offset = Math.max(0, anchor.scroll + nextY - anchor.y);
  const clamped = maximumOffset === null ? offset : Math.min(offset, Math.max(0, maximumOffset));
  return { offset, clamped, truncated: clamped + 0.5 < offset };
}

// Changing the reader language only changes row heights. Keep the existing
// content visible while the target is remeasured so the reader does not flash.
export function shouldFadeReaderForTarget(preserveVisibility: boolean) {
  return !preserveVisibility;
}

// Direct jumps (search results, vocabulary items, deep links) supersede a
// stale/manual-scroll guard. Only passive playback following must yield to it.
export function shouldApplyReaderNavigation(
  explicit: boolean,
  userScrollActive: boolean,
  targetLocked = false,
) {
  return explicit || (!userScrollActive && !targetLocked);
}

export type ReaderPlaybackFollowGuards = {
  userScrollActive: boolean;
  targetLocked: boolean;
};

// Starting or advancing continuous playback must reclaim reader positioning
// from stale manual-scroll and one-shot target guards.
export function resetPlaybackFollowGuards(guards: ReaderPlaybackFollowGuards): ReaderPlaybackFollowGuards {
  if (!guards.userScrollActive && !guards.targetLocked) return guards;
  return { ...guards, userScrollActive: false, targetLocked: false };
}

export function getReaderLanguageAnchorIndex(
  playingIndex: number,
  selectedIndex: number,
  visibleIndex: number,
) {
  if (playingIndex >= 0) return playingIndex;
  if (selectedIndex >= 0) return selectedIndex;
  return Math.max(0, visibleIndex);
}

export type QuestDialogueLayout = { index: number; length: number; offset: number };

export function getQuestReaderTextMetrics(fontSize = 15) {
  const scale = fontSize / 15;
  return {
    scale,
    primaryLineHeight: Math.round(24 * scale),
    translationFontSize: Math.round(14 * scale),
    translationLineHeight: Math.round(22 * scale),
  };
}

export function findPlayableDialoguePosition(
  playableDialogue: Array<{ index: number }>,
  dialogueIndex: number,
) {
  return playableDialogue.findIndex((item) => item.index >= Math.max(0, dialogueIndex));
}

function estimatedLineCount(text: string, charactersPerLine: number) {
  if (!text) return 0;
  return text.split(/\r?\n/).reduce(
    (lines, paragraph) => lines + Math.max(1, Math.ceil(paragraph.length / charactersPerLine)),
    0,
  );
}

function hasVisibleDialogueRole(item: QuestDetail['dialogue'][number]) {
  return Boolean(item.role.en || item.role.zh || item.role.ja || (item.fallbackRole && !/^TALK_ROLE_/i.test(item.fallbackRole)));
}

export function estimateQuestDialogueLayouts(
  dialogue: QuestDetail['dialogue'],
  language: QuestReaderLanguage,
  viewportWidth: number,
  voiceLanguage: VoiceLanguagePreference = 'en-US',
  fontSize = 15,
): QuestDialogueLayout[] {
  // Reader padding + row padding + avatar + gap leave this width for dialogue.
  // The copy controls are revealed for only one long-pressed row at a time.
  const textWidth = Math.max(160, viewportWidth - 108);
  const { scale, primaryLineHeight, translationLineHeight } = getQuestReaderTextMetrics(fontSize);
  const englishCharactersPerLine = Math.max(18, Math.floor(textWidth / (7.7 * scale)));
  const chineseCharactersPerLine = Math.max(10, Math.floor(textWidth / (15 * scale)));
  const japaneseCharactersPerLine = Math.max(10, Math.floor(textWidth / (15 * scale)));
  let offset = 0;
  return dialogue.map((item, index) => {
    const japanesePrimary = language === 'ja' || (language === 'both' && voiceLanguage === 'ja-JP');
    const englishLines = !japanesePrimary && (language === 'en' || language === 'both') ? estimatedLineCount(item.text.en, englishCharactersPerLine) : 0;
    const chineseLines = language === 'zh' || language === 'both' ? estimatedLineCount(item.text.zh, chineseCharactersPerLine) : 0;
    const japaneseLines = japanesePrimary ? estimatedLineCount(item.text.ja || item.text.en || item.text.zh, japaneseCharactersPerLine) : 0;
    const primaryLines = japanesePrimary ? japaneseLines : englishLines;
    const bilingualGap = language === 'both' && primaryLines > 0 && chineseLines > 0 ? 4 : 0;
    // Rows whose role is a TALK_ROLE_* marker render without a role block. Keep
    // the estimate aligned with the rendered row so target scrolling does not
    // land below the matching dialogue.
    const rowBase = language === 'none' || hasVisibleDialogueRole(item) ? 72 : 40;
    const textHeight = englishLines * primaryLineHeight + chineseLines * translationLineHeight + japaneseLines * translationLineHeight + bilingualGap;
    const length = Math.max(rowBase, rowBase + textHeight);
    const layout = { index, length, offset };
    offset += length;
    return layout;
  });
}

export function segmentQuestDialogue(dialogue: QuestDetail['dialogue']) {
  const segments: Array<{ talkId: number; startIndex: number; items: QuestDetail['dialogue'] }> = [];
  let startIndex = 0;
  for (const item of dialogue) {
    const current = segments[segments.length - 1];
    if (!current || current.talkId !== item.talkId) {
      segments.push({ talkId: item.talkId, startIndex, items: [item] });
    } else {
      current.items.push(item);
    }
    startIndex += 1;
  }
  return segments;
}

export function findStepDialogueIndex(quest: QuestDetail, stepIndex: number) {
  if (quest.dialogue.length === 0) return -1;
  const step = quest.steps[stepIndex];
  if (!step) return -1;
  const exact = quest.dialogue.findIndex((item) => item.talkId === step.id);
  if (exact >= 0) return exact;
  const following = quest.dialogue.findIndex((item) => item.talkId >= step.id);
  if (following >= 0) return following;
  return quest.dialogue.length - 1;
}

export function findQuestItemTarget(
  quest: QuestDetail,
  section: QuestReaderSection,
  itemId: string
): QuestWordTarget | null {
  const items = section === 'dialogue' ? quest.dialogue : quest.steps;
  const index = items.findIndex((item) => String(item.id) === itemId);
  return index >= 0 ? { section, index } : null;
}

export function hasLegacyQuestDialogueOrder(quest: QuestDetail) {
  const legacyIds = quest.legacyDialogueIds;
  if (!Array.isArray(legacyIds) || legacyIds.length === 0) return false;
  return legacyIds.length !== quest.dialogue.length
    || legacyIds.some((id, index) => String(id) !== String(quest.dialogue[index]?.id ?? ''));
}

export function resolveQuestDialoguePosition(
  quest: QuestDetail,
  itemId: string | null | undefined,
  dialogueIndex: number | null | undefined,
  savedOrderRevision?: string | null,
) {
  if (itemId) return quest.dialogue.findIndex((item) => String(item.id) === itemId);
  if (!Number.isSafeInteger(dialogueIndex) || Number(dialogueIndex) < 0) return -1;
  const index = Number(dialogueIndex);
  if (savedOrderRevision && savedOrderRevision === quest.dialogueOrderRevision) {
    return index < quest.dialogue.length ? index : -1;
  }

  if (Array.isArray(quest.legacyDialogueIds) && quest.legacyDialogueIds.length > 0) {
    const legacyId = quest.legacyDialogueIds[index];
    return legacyId
      ? quest.dialogue.findIndex((item) => String(item.id) === legacyId)
      : -1;
  }
  if (savedOrderRevision || quest.dialogueOrderChangedFromPrevious) return -1;
  return index < quest.dialogue.length ? index : -1;
}

function normalizeQuestTargetText(value: string) {
  return value.toLocaleLowerCase().replace(/[^\p{L}\p{N}']+/gu, ' ').trim();
}

function targetText(quest: QuestDetail, target: QuestWordTarget) {
  const item = target.section === 'dialogue' ? quest.dialogue[target.index] : quest.steps[target.index];
  return item?.text.en || item?.text.zh || '';
}

export function resolveQuestReaderTarget(
  quest: QuestDetail,
  section: QuestReaderSection,
  itemId: string,
  expectedText?: string | null,
  word?: string | null,
): QuestWordTarget | null {
  const exact = findQuestItemTarget(quest, section, itemId);
  const normalizedExpected = normalizeQuestTargetText(expectedText ?? '');
  if (exact && (!normalizedExpected || normalizeQuestTargetText(targetText(quest, exact)) === normalizedExpected)) {
    return exact;
  }

  if (normalizedExpected) {
    for (const candidateSection of [section, section === 'dialogue' ? 'steps' : 'dialogue'] as const) {
      const items = candidateSection === 'dialogue' ? quest.dialogue : quest.steps;
      const index = items.findIndex((item) => normalizeQuestTargetText(item.text.en || item.text.zh) === normalizedExpected);
      if (index >= 0) return { section: candidateSection, index };
    }
  }

  const normalizedWord = word?.trim();
  return normalizedWord ? findQuestWordTarget(quest, normalizedWord, section) : exact;
}

function normalizeWord(word: string) {
  return word.toLocaleLowerCase();
}

export function extractSelectableWords(text: string) {
  return (text.match(/[A-Za-z]+(?:'[A-Za-z]+)?/g) ?? [])
    .map(normalizeWord);
}

// Build once per detail, rather than tokenize the entire quest for every word.
export function questSelectableWordSet(quest: QuestDetail) {
  const words = new Set<string>();
  for (const item of [...quest.dialogue, ...quest.steps]) {
    for (const word of extractSelectableWords(item.text.en)) words.add(word);
  }
  // Generated vocabulary uses headwords; dialogue often contains plurals or
  // verb forms. Use the same matcher as navigation when adding headwords.
  const surfaceWords = [...words];
  for (const item of quest.vocabulary) {
    if (!words.has(item.word) && surfaceWords.some((token) => tokenMatchesWord(token, item.word))) words.add(item.word);
  }
  return words;
}

function tokenMatchesWord(token: string, word: string) {
  const expected = normalizeWord(word);
  if (token === expected) return true;
  if (expected.length < 3) return false;
  const forms = [expected + 's', expected + 'es', expected + "'s", expected + 'ed', expected + 'ing'];
  if (expected.endsWith('e')) forms.push(expected + 'd', expected.slice(0, -1) + 'ing');
  if (/[^aeiou]y$/.test(expected)) forms.push(expected.slice(0, -1) + 'ies', expected.slice(0, -1) + 'ied');
  if (/[aeiou][bcdfghjklmnpqrstvwxyz]$/.test(expected)) forms.push(expected + expected.slice(-1) + 'ed', expected + expected.slice(-1) + 'ing');
  return forms.includes(token);
}

export function textContainsWord(text: string, word: string) {
  const expected = normalizeWord(word);
  return extractSelectableWords(text)
    .some((token) => tokenMatchesWord(token, expected));
}

export function findQuestWordTarget(
  quest: QuestDetail,
  word: string,
  preferredSection: QuestReaderSection,
  preferredDialogueIndexes?: ReadonlySet<number>,
): QuestWordTarget | null {
  const findIn = (section: QuestReaderSection): QuestWordTarget | null => {
    const items = section === 'dialogue' ? quest.dialogue : quest.steps;
    const preferredIndex = section === 'dialogue' && preferredDialogueIndexes
      ? items.findIndex((item, index) => preferredDialogueIndexes.has(index) && textContainsWord(item.text.en, word))
      : -1;
    const index = preferredIndex >= 0
      ? preferredIndex
      : items.findIndex((item) => textContainsWord(item.text.en, word));
    return index >= 0 ? { section, index } : null;
  };

  return findIn(preferredSection)
    ?? findIn(preferredSection === 'dialogue' ? 'steps' : 'dialogue');
}
