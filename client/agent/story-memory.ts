import { MAX_STORY_TERMS } from './story-retrieval';

export const STORY_MEMORY_TEXT_LIMIT = 120;
export const STORY_INTEREST_TEXT_LIMIT = 48;
export const STORY_MEMORY_TOTAL_LIMIT = 1000;
export const STORY_MEMORY_REQUEST_LIMIT = 480;

export type StoryMemoryKind = 'interest' | 'english';
export type StoryMemoryEntry = { id: string; kind: StoryMemoryKind; text: string; entityId: string | null };
export type StoryMemory = { enabled: boolean; entries: StoryMemoryEntry[] };
export type StoryMemoryCommand = { action: 'save' | 'delete'; kind: StoryMemoryKind; text: string };

export function normalizeStoryMemoryText(value: string) {
  return value.trim().replace(/\s+/gu, ' ');
}

export function storyMemoryTextKey(value: string) {
  return normalizeStoryMemoryText(value).normalize('NFKC').toLowerCase();
}

export function storyInterestTopic(note: string) {
  return normalizeStoryMemoryText(note)
    .replace(/^我\s*(?:一直|特别|更)?\s*(?:对\s*(.+?)\s*感兴趣|(?:喜欢|想了解|关注)\s*(.+?))[。！!]*$/u, '$1$2')
    .replace(/[。！!]+$/u, '');
}

export function storyMemoryNote(kind: StoryMemoryKind, value: string) {
  const text = normalizeStoryMemoryText(value);
  if (!text || kind === 'english' || /^我\s*/u.test(text)) return text;
  return `我对${storyInterestTopic(text)}感兴趣。`;
}

export function readStoryMemoryCommand(question: string): StoryMemoryCommand | null {
  const match = /^(记住|忘掉)\s*(?:我(?:的)?\s*)?(剧情兴趣|英语学习偏好|英语偏好|对)\s*(?:[：:]\s*)?(.*)$/u.exec(question.trim());
  if (!match) {
    if (/^以后(?:都)?(?:这样|这么)教我[。！!]*$/u.test(question.trim())) return { action: 'save', kind: 'english', text: '' };
    const preference = /^以后\s*([^？?]*(?:英语|英文|原句|词汇|表达|理解题)[^？?]*)$/u.exec(question.trim());
    if (preference && /(?:先|只|请|给我|再|不用|不要|每次|都要)/u.test(preference[1])) {
      return { action: 'save', kind: 'english', text: normalizeStoryMemoryText(preference[1]).replace(/[。！!]+$/u, '') };
    }
    return null;
  }
  const [, verb, category, value] = match;
  const kind = category.startsWith('英语') ? 'english' : 'interest';
  const action = verb === '记住' ? 'save' : 'delete';
  const text = normalizeStoryMemoryText(value).replace(category === '对' ? /(?:感兴趣|的兴趣)?[。！!]*$/u : /[。！!]+$/u, '');
  return { action, kind, text: action === 'save' ? storyMemoryNote(kind, text) : text };
}

export function storyMemoryTextLimit(kind: StoryMemoryKind) {
  return kind === 'interest' ? STORY_INTEREST_TEXT_LIMIT : STORY_MEMORY_TEXT_LIMIT;
}

export function isStoryRecommendation(question: string) {
  const text = question.trim().replace(/[？?。！!]+$/u, '');
  return /^(?:(?:请问|请)?(?:接下来|下一步|之后)?\s*(?:我|我们)?(?:该|应该|可以)?(?:读什么|看什么|做什么任务|玩哪个任务|学哪段剧情)|(?:请)?(?:根据我的兴趣|按我的兴趣)?(?:帮我|给我)?推荐(?:一下|一些|一段|一个|个|几个)?(?:任务|剧情|故事|篇章)(?:吧|好吗)?|what (?:should|could|can) i (?:read|play) next|(?:please )?recommend (?:me )?(?:a |some )?(?:quests?|stor(?:y|ies)))$/iu.test(text);
}

// A quoted phrase can itself be the topic of a lesson. Only treat a refusal
// as an instruction when the negation directly governs a practice request.
export function storyPracticeRequest(question: string) {
  const prose = question.replace(/《[^》]*》|「[^」]*」|『[^』]*』|“[^”]*”|"[^"]*"/gu, ' ');
  const noChinesePractice = /(?:不要|不用|不需要|无需|不必|不想|别|跳过)\s*再?(?:给我再?)?(?:出(?:一道)?题|练一[下题]|(?:出|布置|安排|提供|加上?|附上?|做)?(?:一[道个]|任何)?(?:(?:英译中|中译英|翻译)?练习题?|跟练题?|题目))/u;
  const noEnglishPractice = /\b(?:no|without|skip|omit|avoid|(?:do not|don['’]t|no need to)\s+(?:include|add|give(?: me)?|ask(?: me)?|want|need|assign|provide|offer))\s+(?:(?:a|an|any|the|one|another|extra|more)\s+){0,2}(?:(?:practice|follow-up|quiz|translation)\s+(?:questions?|exercises?|prompts?)|exercises?|quiz(?:zes)?|practice)\b/iu;
  if (noChinesePractice.test(prose) || noEnglishPractice.test(prose)) return 'skip';
  if (/(?:练习题|跟练题|给我.{0,12}(?:练一下|练一题|出一道题))|\b(?:practice|follow-up|quiz)\s+(?:questions?|exercises?|prompts?)\b/iu.test(prose)) return 'quick';
}

export function storyTranslationExercise(question: string, notes: string[]) {
  const directionIn = (text: string) => {
    const match = /(?:不要|不用|无需|别)?\s*(英译中|英文译成中文|英文翻译成中文|中译英|中文译成英文|中文翻译成英文|English[- ]to[- ]Chinese|Chinese[- ]to[- ]English)/iu.exec(text);
    if (!match) return undefined;
    const enToZh = /^(?:英|English)/iu.test(match[1]);
    const negated = /不要|不用|无需|别/u.test(match[0]);
    return { direction: enToZh ? 'en-to-zh' as const : 'zh-to-en' as const, negated };
  };
  if (/(?:这次|本次)?只(?:要|给我|给)(?:英文|中文)/u.test(question)) return undefined;
  const explicit = directionIn(question);
  if (explicit?.negated) return undefined;
  const preferred = notes.find(note => directionIn(note));
  const saved = preferred && directionIn(preferred);
  const direction = explicit?.direction ?? (saved && !saved.negated ? saved.direction : undefined);
  if (!direction) return undefined;
  const title = (explicit ? question : preferred)?.match(/以[「『“"]([^」』”"\n]{1,30})[」』”"](?:为|作)标题/u)?.[1] ?? '翻译练习';
  return { direction, title };
}

export function selectStoryMemory(memory: StoryMemory | undefined, use: Record<StoryMemoryKind, boolean>) {
  let chosen: Partial<Record<StoryMemoryKind, string[]>> = {};
  if (!memory?.enabled) return undefined;
  for (const { kind, text } of memory.entries) {
    if (!use[kind]) continue;
    const entries = chosen[kind] ?? [];
    if (kind === 'interest' && entries.length === MAX_STORY_TERMS) continue;
    const next = { ...chosen, [kind]: [...entries, storyMemoryNote(kind, text)] };
    if (JSON.stringify(next).length <= STORY_MEMORY_REQUEST_LIMIT) chosen = next;
  }
  return chosen.interest || chosen.english ? chosen : undefined;
}
