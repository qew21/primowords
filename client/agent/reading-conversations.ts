import type { StoryTurn } from './story-agent';
import type { ReadingPracticeContext } from './reading-tutor';
import { isReadingPracticeContext } from './reading-tutor';

type Target = Pick<ReadingPracticeContext, 'questId' | 'questionId'>;

export function practiceTarget(quest?: string, question?: string): Target | undefined {
  if (quest === undefined && question === undefined) return;
  if (typeof quest !== 'string' || !/^[1-9]\d*$/u.test(quest) || !Number.isSafeInteger(Number(quest))
    || typeof question !== 'string' || !/^q[1-6]$/u.test(question)) {
    throw new Error('练习链接无效，请从任务页重新进入。');
  }
  return { questId: Number(quest), questionId: question };
}

// Ordinary threads use UUIDs. A prefix lets the existing recency index find
// the matching thread without reading conversation bodies or using a second history.
export function practiceQuestPrefix(questId: number) {
  return 'practice:' + questId + ':';
}

function prefix(target: Target) {
  return practiceQuestPrefix(target.questId) + target.questionId + ':';
}

export function newThreadId(uuid: string, target?: Target) {
  return target ? prefix(target) + uuid : uuid;
}

export function latestThreadFor(threads: { id: string }[], target?: Target) {
  return threads.find(thread => target ? thread.id.startsWith(prefix(target)) : !thread.id.startsWith('practice:'))?.id;
}

export function practiceLabel(item: ReadingPracticeContext) {
  return item.questTitle + ' · 第 ' + item.questionId.slice(1) + ' 题';
}

export function storyThreadTitle(turn: StoryTurn) {
  return turn.practice ? '读后练习 · ' + practiceLabel(turn.practice) : turn.question.slice(0, 60);
}

export function validateThreadPractice(id: string, turns: StoryTurn[]) {
  const item = turns[0]?.practice;
  if (!id.startsWith('practice:') && turns.every(turn => turn.practice === undefined)) return;
  if (!isReadingPracticeContext(item) || !id.startsWith(prefix(item))
    || turns.some(turn => !isReadingPracticeContext(turn.practice)
      || turn.practice.questId !== item.questId || turn.practice.questionId !== item.questionId
      || turn.practice.question !== item.question || turn.practice.reference !== item.reference)) {
    throw new Error('无法核对练习对话的题目，原记录已保留。');
  }
  return item;
}

export class StoryLinkError extends Error {}

export function threadForRoute(threads: { id: string }[], target: Target | undefined, conversation?: string) {
  if (conversation === undefined) return latestThreadFor(threads, target);
  if (conversation === 'new') return;
  if (!threads.some(entry => entry.id === conversation)
    || (target ? !conversation.startsWith(prefix(target)) : conversation.startsWith('practice:'))) {
    throw new StoryLinkError('这条对话已删除或与题目不匹配，请回到 AI 后重新选择。');
  }
  return conversation;
}

export function conversationParams(id: string, saved: boolean, target?: Target) {
  return {
    conversation: saved ? id : 'new',
    practiceQuest: target?.questId.toString(),
    practiceQuestion: target?.questionId,
  };
}
