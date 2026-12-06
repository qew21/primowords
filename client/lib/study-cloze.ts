import { getStoredUser } from './api';
import { createStudyReviewEventId } from '../../shared/study-review';
import type { DialogueClozeQuestion } from './dialogue-cloze';
import { studyDateKey, STUDY_DAY_BOUNDARY } from '../../shared/study-day';
import { claimClozeAttempt, clozeOutcomeMessage, saveClozeOutcome } from './study-cloze-state';

export async function recordDialogueClozeAttempt(question: DialogueClozeQuestion, deckId: string, dateKey: string, result: { matched: boolean; helped: boolean; revealed: boolean }): Promise<string> {
  if (studyDateKey(new Date()) !== dateKey) throw new Error('已到北京时间凌晨 4 点，请返回今日词单重新开始。');
  const user = await getStoredUser();
  if (!user?.id) throw new Error('请登录后保存填空作答记录。');
  const candidate = {
    kind: 'cloze' as const, eventId: createStudyReviewEventId(), reviewEventId: question.reviewEventId ?? '',
    userId: user.id, deckId, word: question.word, dateKey, dayBoundary: STUDY_DAY_BOUNDARY, occurredAt: Date.now(), timezoneOffsetMinutes: new Date().getTimezoneOffset(), ...result,
  };
  const record = await claimClozeAttempt(candidate);
  const outcome = { reason: record.attempt.matched && !record.attempt.helped && !record.attempt.revealed
    ? 'unchanged' as const : 'assisted' as const };
  await saveClozeOutcome(record.attempt, outcome);
  return clozeOutcomeMessage(record.attempt.eventId === candidate.eventId ? outcome : { reason: 'already-attempted' });
}
