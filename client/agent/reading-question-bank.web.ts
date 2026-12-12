import type { QuestDetail } from '../types/genshin';
import { formatQuestDisplayText } from '../lib/quest-text-format';
import { isReadingPracticeContext, type ReadingPracticeContext } from './reading-tutor';
import { publicClientConfig } from '../lib/public-client-config';
import { webContentUrl } from '../lib/web-content-url.web';
import { validateReadingQuestions, type ReadingQuestion } from './reading-question-schema';

export type { ReadingQuestion } from './reading-question-schema';

export function hasReadingQuestions(quest: QuestDetail): boolean {
  if (!publicClientConfig.localMode) return false;
  let count = 0;
  for (const line of quest.dialogue) {
    if (line.text.en.trim()) count += 1;
    if (count > 10) return true;
  }
  return false;
}

export async function readReadingQuestions(quest: QuestDetail): Promise<ReadingQuestion[]> {
  const revision = process.env.EXPO_PUBLIC_READING_QUESTION_REVISION;
  if (!revision || !/^[a-f0-9]{20}$/.test(revision) || !Number.isSafeInteger(quest.id) || !hasReadingQuestions(quest)) {
    throw new Error('当前任务没有匹配的阅读题包，请检查本地内容。');
  }
  const path = webContentUrl(publicClientConfig.contentRevision, `reading-questions/${revision}/${quest.id}.json`);
  const response = await fetch(path, { credentials: 'same-origin', cache: 'no-cache' });
  if (!response.ok) throw new Error('读取阅读题失败，请重试。');
  return validateReadingQuestions(await response.json(), quest);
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
