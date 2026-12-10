import type { StudyReviewPayload } from './study-review';
import type { PhraseStudyReviewPayload } from './phrase-study';
import type { StudyClozeAttempt, StudyClozeOutcome } from './study-cloze';

export const STUDY_SYNC_BATCH_SIZE = 20;
export const AUTO_SYNC_INTERVAL_MS = 5 * 60 * 1000;
export type StudySyncPayload = StudyReviewPayload | StudyClozeAttempt | PhraseStudyReviewPayload;
export type StudySyncResult = { eventId: string; status: number; data: { error?: string; code?: string; duplicate?: boolean; confirmed?: import('./offline-study').OfflineWordProgress | import('./phrase-study').PhraseStudyProgress } & Partial<StudyClozeOutcome> };
