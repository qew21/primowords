import type { QuestDetail } from '../types/genshin';
import type { SentenceContext } from '../components/SentenceWordPanel';
import { getQuestDialogId, type QuestReaderSection } from './quest-reader';
import { formatQuestDisplayText } from './quest-text-format';
import { presentSentence, type SentencePresentation } from './sentence-presentation';

export type QuestSentencePosition = {
  questId: number;
  section: QuestReaderSection;
  index: number;
  presentation: SentencePresentation;
  initialWordOffset?: number;
};

export function questSentenceAt(detail: QuestDetail, position: QuestSentencePosition): SentenceContext | null {
  const { questId, section, index, presentation, initialWordOffset } = position;
  const item = detail[section][index];
  if (detail.id !== questId || !item) return null;
  const dialogId = section === 'dialogue' ? getQuestDialogId(detail.dialogue[index]) : null;
  return {
    en: formatQuestDisplayText(item.text.en, 'en'), zh: formatQuestDisplayText(item.text.zh, 'zh'),
    ja: item.text.ja && formatQuestDisplayText(item.text.ja, 'ja'),
    ko: item.text.ko && formatQuestDisplayText(item.text.ko, 'ko'),
    presentation, initialWordOffset,
    quest: { questId, version: detail.version, questTitle: detail.title.zh || detail.title.en,
      section, itemId: String(item.id), dialogId },
  };
}

// Dialogue order, not the playback queue: unvoiced lines are readable too.
export function adjacentQuestSentence(detail: QuestDetail, position: QuestSentencePosition, direction: -1 | 1) {
  const { questId, section, presentation } = position;
  if (detail.id !== questId || section !== 'dialogue' || !detail.dialogue[position.index]) return null;
  for (let index = position.index + direction; index >= 0 && index < detail.dialogue.length; index += direction) {
    const next = { questId, section, index, presentation };
    const sentence = questSentenceAt(detail, next);
    if (sentence && presentSentence(sentence, presentation).primary) return next;
  }
  return null;
}
