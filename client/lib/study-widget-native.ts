/* eslint-disable @typescript-eslint/no-unused-vars -- Browser builds expose the native widget API as no-op compatibility stubs. */
export type StudyWidgetRatingAction = {
  eventId: string;
  userId: string;
  deckId: string;
  cardId: string;
  cardKind: 'word' | 'phrase';
  phraseId: string;
  difficulty: 'again' | 'hard' | 'good' | 'easy';
  phase: 'new' | 'learning' | 'review' | 'relearning';
  dateKey: string;
  occurredAt: number;
};

export const publishStudyWidgetCard = async (_snapshot: Record<string, unknown>) => undefined;
export const clearStudyWidgetCard = async () => undefined;
export const getPendingStudyWidgetRating = async (_eventId: string): Promise<StudyWidgetRatingAction | null> => null;
export const getPendingStudyWidgetRatingEventId = async (): Promise<string | null> => null;
export const getPendingStudyWidgetRatingRecoveryInfo = async (): Promise<{ eventId: string; attemptedAt: number; inProgress: boolean } | null> => null;
export const getLastStudyWidgetRatingEventId = async (): Promise<string | null> => null;
export const completeStudyWidgetRating = async (_eventId: string, _snapshot: Record<string, unknown>) => false;
export const failStudyWidgetRating = async (_eventId: string, _message: string) => undefined;
