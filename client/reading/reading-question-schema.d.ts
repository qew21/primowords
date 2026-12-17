import type { QuestDetail } from '../types/genshin';

export type ReadingQuestion = {
  id: string;
  difficultyLevel: number;
  question: { en: string; zh: string };
  expectedAnswer: { en: string; zh: string };
  evidenceDialogIds: string[];
};

export function validateReadingQuestions(record: unknown, quest: QuestDetail): ReadingQuestion[];
