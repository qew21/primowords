import type { QuestDetail } from '../types/genshin';
import { readQuestionRecord } from './question-record';
import { validateReadingQuestions, type ReadingQuestion } from './reading-question-schema';

export type { ReadingQuestion } from './reading-question-schema';

export function hasReadingQuestions(quest: QuestDetail): boolean {
  let count = 0;
  for (const line of quest.dialogue) {
    if (line.text.en.trim()) count += 1;
    if (count > 10) return true;
  }
  return false;
}

export async function readReadingQuestions(quest: QuestDetail): Promise<ReadingQuestion[]> {
  if (!Number.isSafeInteger(quest.id) || !hasReadingQuestions(quest)) throw new Error('当前任务没有匹配的阅读题包。');
  return validateReadingQuestions(await readQuestionRecord(quest.id), quest);
}
