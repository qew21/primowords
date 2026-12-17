import type { QuestDetail } from '../types/genshin';
import { formatQuestDisplayText } from '../lib/quest-text-format';
import { isReadingPracticeContext, type ReadingPracticeContext } from './reading-tutor';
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

export async function readPracticeContext(quest: QuestDetail, questionId: string): Promise<ReadingPracticeContext> {
  const item = (await readReadingQuestions(quest)).find(question => question.id === questionId);
  if (!item) throw new Error('任务中没有这道题，请重新打开任务。');
  const evidence = item.evidenceDialogIds.map(id => {
    const line = quest.dialogue.find(row => row.id === id)!;
    return [line.role.en, formatQuestDisplayText(line.text.en, 'en')].filter(Boolean).join(': ');
  });
  const context = {
    questId: quest.id, questTitle: quest.title.zh || quest.title.en, questionId,
    question: item.question.en, translation: item.question.zh, reference: item.expectedAnswer.en, evidence,
  };
  if (!isReadingPracticeContext(context)) throw new Error('本题的学习材料格式无效，请检查本地题包。');
  return context;
}
