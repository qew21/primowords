import type { CardProgress } from '../types/anki';
import { studyDayEnd, studyDayStart } from '../../shared/study-day';
import { newCardQuotaForRequest } from '../../shared/study-session';
import { isOfflineStudyCardId } from '../../shared/offline-study';

type WordCard = {
  /** Existing Anki identity within this deck, including cards imported before generated IDs. */
  id: number;
  /** Existing server identity for review uploads. */
  studyCardId: string;
};

type SelectedWordCard<TCard extends WordCard> = {
  card: TCard;
  phase: 'new' | 'learning' | 'review';
};

type WordQueueInput<TCard extends WordCard> = {
  dateKey: string;
  /** Eligible cards in the existing deck order, after scope and content validation. */
  catalog: readonly TCard[];
  /** Eligible favorites in favorite order. They can be outside the selected levels. */
  favorites: readonly TCard[];
  progress: ReadonlyMap<number, CardProgress>;
  introducedToday: ReadonlySet<number>;
  dailyNewCards: number;
  extraNewCards?: number;
  /** Cards already in the open queue during an explicit append. */
  excludedCardIds?: ReadonlySet<number>;
};

export function selectLocalWordQueue<TCard extends WordCard>({
  dateKey, catalog, favorites, progress, introducedToday, dailyNewCards,
  extraNewCards = 0, excludedCardIds,
}: WordQueueInput<TCard>) {
  if (!Number.isSafeInteger(dailyNewCards) || dailyNewCards < 1
    || !Number.isSafeInteger(extraNewCards) || extraNewCards < 0) {
    throw new Error('新学额度无效，请重新同步学习设置。');
  }

  const dayStart = studyDayStart(dateKey);
  const dayEnd = studyDayEnd(dateKey);
  const identities = new Map<number, string>();
  const idsByStudyCard = new Map<string, number>();
  const due: Array<SelectedWordCard<TCard>> = [];
  const fresh: Array<SelectedWordCard<TCard>> = [];
  const maxNew = extraNewCards || dailyNewCards;

  // Visit every identity once per source, without per-card database calls or sorting.
  for (const source of [favorites, catalog]) {
    const sourceIds = new Set<number>();
    for (const card of source) {
      const studyCardId = identities.get(card.id);
      const ankiId = idsByStudyCard.get(card.studyCardId);
      if (!isOfflineStudyCardId(card.id) || !card.studyCardId.trim()
        || sourceIds.has(card.id)
        || (studyCardId !== undefined && studyCardId !== card.studyCardId)
        || (ankiId !== undefined && ankiId !== card.id)) {
        throw new Error('本机学习卡片编号无效或重复，请重新准备词库；学习记录已保留。');
      }
      sourceIds.add(card.id);
      if (studyCardId !== undefined) continue;
      identities.set(card.id, card.studyCardId);
      idsByStudyCard.set(card.studyCardId, card.id);
      if (excludedCardIds?.has(card.id)) continue;

      const record = progress.get(card.id);
      if (record && (record.cardId !== card.id || !Number.isSafeInteger(record.reviewCount)
        || record.reviewCount < 0 || !Number.isFinite(record.interval)
        || !Number.isFinite(record.lastReview) || !Number.isFinite(record.nextReview))) {
        throw new Error('本机单词进度无效，请重新同步学习进度；原记录已保留。');
      }
      if (record?.mastered) continue;
      if (record && record.reviewCount > 0) {
        if (record.lastReview < dayStart && record.nextReview < dayEnd) {
          due.push({ card, phase: record.interval < 1 ? 'learning' : 'review' });
        }
      } else if (fresh.length < maxNew) {
        // A zero-review reset fence is still retained in progress for synchronization.
        fresh.push({ card, phase: 'new' });
      }
    }
  }

  const newQuota = newCardQuotaForRequest(dailyNewCards, introducedToday.size, extraNewCards, due.length);
  const newCards = fresh.slice(0, newQuota);
  return { cards: [...due, ...newCards], reviewCount: due.length, newCount: newCards.length };
}
