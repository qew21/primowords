import { getStoredUser } from './api';
import { createStudyReviewEventId } from '../../shared/study-review';
import type { DialogueClozeQuestion } from './dialogue-cloze';
import { studyDateKey, STUDY_DAY_BOUNDARY } from '../../shared/study-day';
import { claimClozeAttempt, clozeOutcomeMessage, readClozeAttempt } from './study-cloze-state';
import { enqueueStudyReview, flushStudySyncQueue, getStudySyncFailure } from './study-sync-queue';

export async function recordDialogueClozeAttempt(question: DialogueClozeQuestion, deckId: string, dateKey: string, result: { matched: boolean; helped: boolean; revealed: boolean }, sync = true): Promise<string> {
  if (studyDateKey(new Date()) !== dateKey) throw new Error('已到北京时间凌晨 4 点，请返回今日词单重新开始。');
  const user = await getStoredUser();
  if (!user?.id) throw new Error('请登录后保存填空作答记录。');
  const candidate = {
    kind: 'cloze' as const, eventId: createStudyReviewEventId(), reviewEventId: question.reviewEventId ?? '',
    userId: user.id, deckId, word: question.word, dateKey, dayBoundary: STUDY_DAY_BOUNDARY, occurredAt: Date.now(), timezoneOffsetMinutes: new Date().getTimezoneOffset(), ...result,
  };
  const record = await claimClozeAttempt(candidate);
  if (!record.attempt.reviewEventId) return clozeOutcomeMessage({ reason: 'legacy' });
  if (!record.outcome) {
    await enqueueStudyReview(record.attempt);
    if (sync) await flushStudySyncQueue(true);
    if (sync) {
      const failure = await getStudySyncFailure(record.attempt.eventId);
      if (failure) throw new Error(failure);
    }
  }
  const saved = await readClozeAttempt(candidate);
  if (record.attempt.eventId !== candidate.eventId && record.outcome) return clozeOutcomeMessage({ reason: 'already-attempted' });
  return saved?.outcome ? clozeOutcomeMessage(saved.outcome) : '作答已保存，评分待同步；联网后重试同步';
}
