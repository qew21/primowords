import { readingTutorLanguage } from './reading-tutor';
import { storyReplyLanguage } from './story-language';
import { isStoryTurnComplete, type StoryTurn } from './story-turn';

export type StoryShareContent = {
  english: boolean;
  practice: boolean;
  prompt?: string;
  learner?: string;
  reply: string;
  sources: { numbers: number[]; title: string }[];
};

// Construct the preview and export from the same explicit list of public fields.
// Never pass the turn, practice context or evidence objects to the image renderer.
export function storyShareContent(turn: StoryTurn, includeInput: boolean): StoryShareContent {
  if (!isStoryTurnComplete(turn)) throw new Error('请等待 AI 完成回答后再分享。');
  const { practice, question, reply } = turn;
  const english = (turn.language ?? (practice ? readingTutorLanguage(question) : storyReplyLanguage(question))) === 'en';
  if (practice) {
    return {
      english, practice: true, prompt: practice.question, ...(includeInput ? { learner: question } : {}),
      reply, sources: [{ title: practice.questTitle, numbers: [] }],
    };
  }

  // The visible citation numbers follow the original list, not model IDs or
  // the order of deduplicated titles. First-generation turns had one source.
  const groups = new Map<string, StoryShareContent['sources'][number]>();
  const citations = turn.sources ?? (turn.source ? [turn.source] : []);
  citations.forEach(({ questId, title }, index) => {
    const key = `${questId}:${title}`;
    const group = groups.get(key);
    if (group) group.numbers.push(index + 1);
    else groups.set(key, { title, numbers: [index + 1] });
  });
  return {
    english, practice: false, ...(includeInput ? { prompt: question } : {}),
    reply, sources: [...groups.values()],
  };
}
