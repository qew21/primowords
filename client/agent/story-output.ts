import { storyReplyLanguage, type StoryLanguage } from './story-language';
import type { StoryFocus } from './story-focus';
import type { storyTranslationExercise } from './story-memory';
import { storyKeywords } from './story-retrieval';
import type { StorySource, ToolCall } from './story-turn';

type SearchPlan = { intent: 'story' | 'language' | 'general'; keywords: string[]; recent: boolean; usePrevious: boolean;
  practiceEnglish?: boolean; recommendStory?: boolean; research?: boolean; focus?: StoryFocus };

export class ModelOutputError extends Error {
  constructor(readonly stage: string, message: string) { super(message); }
}

function extractJsonObject(content: string): Record<string, unknown> | null {
  const text = content.trim().replace(/^\uFEFF/u, '');
  if (!text) return null;
  const candidates = [text];
  const fenced = text.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/iu);
  if (fenced?.[1]) candidates.unshift(fenced[1].trim());
  for (const candidate of candidates) {
    try {
      const value: unknown = JSON.parse(candidate);
      if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>;
    } catch { /* Try a single balanced object below. */ }
  }

  const start = text.indexOf('{');
  if (start < 0 || /^[\s]*\[/u.test(text.slice(0, start))) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < text.length; index += 1) {
    const character = text[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (character === '\\') escaped = true;
      else if (character === '"') inString = false;
      continue;
    }
    if (character === '"') inString = true;
    else if (character === '{') depth += 1;
    else if (character === '}') {
      depth -= 1;
      if (depth === 0) {
        try {
          const value: unknown = JSON.parse(text.slice(start, index + 1));
          return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
        } catch { return null; }
      }
    }
  }
  return null;
}

export function readJson(content: unknown, stage: string) {
  if (typeof content !== 'string' || !content.trim()) {
    throw new ModelOutputError(stage, stage + '没有返回可读取的 JSON。');
  }
  const value = extractJsonObject(content);
  if (value) return value;
  throw new ModelOutputError(stage, stage + '返回的内容不是有效 JSON 对象。');
}

export function parsePlan(content: unknown): SearchPlan {
  const value = readJson(content, '关键词分析');
  if (value.intent !== 'story' && value.intent !== 'language' && value.intent !== 'general') {
    throw new ModelOutputError('关键词分析', 'JSON 中的 intent 不是有效检索意图。');
  }
  if (!Array.isArray(value.keywords) || value.keywords.length > 5 || value.keywords.some(word => typeof word !== 'string')
    || typeof value.recent !== 'boolean' || typeof value.usePrevious !== 'boolean'
    || [value.practiceEnglish, value.recommendStory, value.research].some(flag => flag !== undefined && typeof flag !== 'boolean')) {
    throw new ModelOutputError('关键词分析', 'JSON 中的关键词或选项不符合检索计划格式。');
  }
  return { intent: value.intent, keywords: storyKeywords(value.keywords), recent: value.recent, usePrevious: value.usePrevious,
    focus: value.focus === 'members' || value.focus === 'cause' ? value.focus : undefined,
    practiceEnglish: value.practiceEnglish === true, recommendStory: value.recommendStory === true, research: value.research === true };
}

export function readToolCalls(value: unknown): ToolCall[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > 2 || value.some(call => !call || call.type !== 'function'
    || typeof call.id !== 'string' || !call.id || typeof call.function?.name !== 'string'
    || typeof call.function?.arguments !== 'string' || call.function.arguments.length > 1000)
    || new Set(value.map(call => call.id)).size !== value.length) {
    throw new ModelOutputError('工具调用', '模型返回的工具调用缺少有效 ID、名称或 JSON 参数。');
  }
  for (const call of value) {
    try { readJson(call.function.arguments, '工具参数'); }
    catch (error) {
      throw new ModelOutputError('工具调用', error instanceof Error ? error.message : '工具参数不是有效 JSON。');
    }
  }
  return value;
}

export class StoryCitationError extends ModelOutputError {
  constructor(readonly received: unknown[]) {
    super('剧情回答', '模型返回了无法核实的出处编号，请展开“校验引用”诊断并重试。');
  }
}

function resolveCitation(value: unknown, sources: ReadonlyMap<string, StorySource>) {
  const resolveText = (text: string) => {
    const normalized = text.trim().replace(/^`(.+)`$/u, '$1');
    const exact = sources.get(normalized);
    if (exact) return exact;
    const aliases = new Map<string, StorySource>();
    for (const source of sources.values()) {
      if (source.itemId === normalized || `${source.questId}:${source.itemId}` === normalized
        || (source.dialogId !== null && String(source.dialogId) === normalized)) aliases.set(source.id, source);
    }
    return aliases.size === 1 ? aliases.values().next().value ?? null : null;
  };

  if (typeof value === 'string') return resolveText(value);
  if (typeof value === 'number' && Number.isSafeInteger(value)) return resolveText(String(value));
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const identifier = value as Record<string, unknown>;
  if (typeof identifier.id === 'string' || typeof identifier.id === 'number') return resolveCitation(identifier.id, sources);
  if (Number.isSafeInteger(identifier.questId) && typeof identifier.itemId === 'string') {
    const matches = [...sources.values()].filter(source => source.questId === identifier.questId && source.itemId === identifier.itemId);
    return matches.length === 1 ? matches[0] : null;
  }
  if (typeof identifier.dialogId === 'string' || (typeof identifier.dialogId === 'number' && Number.isSafeInteger(identifier.dialogId))) {
    const dialogId = String(identifier.dialogId);
    const matches = [...sources.values()].filter(source => source.dialogId !== null && String(source.dialogId) === dialogId
      && (identifier.questId === undefined || source.questId === identifier.questId));
    return matches.length === 1 ? matches[0] : null;
  }
  return null;
}

// Ask the model to repair obvious slips in narrative prose. Do not rewrite a
// citation, an intentional language example or a character's quoted dialogue.
function checkStoryProse(reply: string, question: string, language: StoryLanguage, citations: StorySource[]) {
  const prose = reply.replace(/《[^》]*》|「[^」]*」|『[^』]*』|“[^”]*”|"[^"]*"/gu, ' ');
  const media = /截图|截屏|图片|附件|\b(?:screenshots?|images?|attachments?)\b/iu;
  const mediaClaim = /(?:截图|截屏|图片|附件)[中里上]?(?:的(?:原文|对白|文字|内容))?(?:显示|表明|写着|说的|提到|可以?看[到出])|\b(?:screenshot|image|attachment)\s+(?:shows|states|says|reads|confirms)\b/iu;
  const claimsToSeeMedia = prose.split(/[，。？！,.!?\n]/u).some(clause =>
    mediaClaim.test(clause) && !/(?:如果|假如|无法|没有|未提供|看不到|\bif\b|cannot|can't)/iu.test(clause));
  if (claimsToSeeMedia && !media.test(question)
    && !citations.some(source => media.test(source.zh) || media.test(source.en) || media.test(source.title))) {
    throw new ModelOutputError('剧情回答', language === 'en'
      ? 'Only text was provided. Attribute claims to the cited text, not to screenshots or attachments.'
      : '本轮只提供了文本资料。请说明引用的原文，不要声称截图或附件显示了什么。');
  }

  // Isolated English interrogatives inside Chinese clauses are suspicious in
  // a monolingual story answer. Leave names, acronyms and English lines alone.
  const languageTask = /英[文语]|中英|双语|翻译|语法|词义|单词|词汇|问句|疑问词|怎么说|例句|跟练|练习/u;
  if (language !== 'zh' || /[a-z]/iu.test(question) || languageTask.test(question) || languageTask.test(prose)) return;
  const slip = prose.match(/\p{Script=Han}(?:是|叫|由|从|向|给|在|到|为|用)\s*(who|whom|whose|what|which|where|when|why|how)(?=[，。？！；、,;!?\n]|$)/iu);
  if (slip && !/^[A-Z]+$/u.test(slip[1])
    && !citations.some(source => source.speaker === slip[1] || source.title === slip[1] || source.zh.includes(slip[1]))) {
    throw new ModelOutputError('剧情回答', '中文叙述中出现了孤立的英文疑问词。请用自然中文表达，保留原文引语、专名和出处。');
  }
}

export function checkedReply(content: unknown, sources: ReadonlyMap<string, StorySource>, plot: boolean, range: string,
  exercise: ReturnType<typeof storyTranslationExercise>, quickPractice: boolean, language: StoryLanguage, question?: string) {
  const value = readJson(content, '剧情回答');
  if ((value.status !== 'answered' && value.status !== 'insufficient') || typeof value.reply !== 'string'
    || !value.reply.trim() || value.reply.length > 4000) {
    throw new ModelOutputError('剧情回答', 'JSON 必须包含 status=answered 或 insufficient，以及非空的 reply。');
  }
  const marker = /\[(d\d+)\]/gu;
  const inline = [...new Set([...value.reply.matchAll(marker)].map(match => match[1]))];
  // The text is authoritative. A separate list can help diagnose old responses without inline markers.
  const requested = inline.length ? inline : value.sourceIds ?? [];
  if (!Array.isArray(requested)) {
    throw new ModelOutputError('剧情回答', '请在正文中使用本轮出处的 [dN] 标记。');
  }
  const citations = new Map<string, StorySource>();
  const unresolved: unknown[] = [];
  for (const id of requested) {
    const source = inline.length ? sources.get(id) : resolveCitation(id, sources);
    if (!source) unresolved.push(id);
    else citations.set(source.id, source);
  }
  if (unresolved.length) throw new StoryCitationError(unresolved);
  const verifiedCitations = [...citations.values()];
  if (plot && value.status === 'answered' && !verifiedCitations.length) {
    throw new ModelOutputError('剧情回答', '剧情回答声明已回答，却没有可核实的出处；请引用本轮出处，证据不足时返回 insufficient。');
  }
  if (plot && !verifiedCitations.length) {
    if (language === 'en') return { reply: sources.size
      ? 'I found possibly related passages, but none confirms the answer. A quest title, character name, or line of dialogue would help me look again.'
      : 'I could not find evidence within the selected story scope. Try a quest title, character name, or line of dialogue.', sources: [] };
    return { reply: sources.size
      ? '我找到了可能相关的片段，但还没有能确认答案的出处。可以补一个任务名、称号或记得的台词，我再查。'
      : '在「' + range + '」中没有找到能回答这个问题的剧情资料。可以补一个角色称号、任务名或原文关键词。', sources: [] };
  }
  if (/\bd\d+\b/iu.test(value.reply.replace(marker, '')) || (inline.length > 0 && /\[\d+\]/u.test(value.reply))
    || inline.length !== verifiedCitations.length) {
    throw new ModelOutputError('剧情回答', '正文须用本轮 [dN] 紧跟相关事实，不能写裸 ID 或自行给出处编号。只保留正文中的出处标记。');
  }
  if (language === 'en' && storyReplyLanguage(value.reply.replace(marker, '')) === 'zh' && /\p{Script=Han}/u.test(value.reply)) {
    throw new ModelOutputError('剧情回答', 'Reply in English, using the English quest evidence where available.');
  }
  if (plot && question && !exercise && !quickPractice) {
    checkStoryProse(value.reply.replace(marker, ''), question, language, verifiedCitations);
  }
  let reply = value.reply.trim().replace(marker, (_, id: string) => '[' + (inline.indexOf(id) + 1) + ']');
  if (exercise) {
    const sourceText = (value.exercise as { sourceText?: unknown } | undefined)?.sourceText;
    const english = exercise.direction === 'en-to-zh';
    if (typeof sourceText !== 'string' || sourceText.trim().length < 4 || sourceText.length > 240 || /[\r\n]/u.test(sourceText)
      || (english ? !/[a-z]{2}/iu.test(sourceText) || /\p{Script=Han}/u.test(sourceText) : !/\p{Script=Han}{2}/u.test(sourceText))) {
      throw new ModelOutputError('剧情回答', '翻译练习的 exercise.sourceText 必须是待翻译的' + (english ? '英文' : '中文') + '原句，不能附上译文。');
    }
    const normalizedExercise = sourceText.normalize('NFKC').trim().replace(/\p{P}+$/u, '').toLowerCase();
    if (reply.normalize('NFKC').toLowerCase().includes(normalizedExercise)) {
      throw new ModelOutputError('剧情回答', '练习原句已经出现在讲解里，请另外写一道包含目标表达的新句子。');
    }
    const direction = language === 'en'
      ? 'Translate the following ' + (english ? 'English sentence into Chinese' : 'Chinese sentence into English') + '.'
      : '请把下面的' + (english ? '英文译成中文' : '中文译成英文');
    const title = language === 'en' && exercise.title === '翻译练习' ? 'Translation practice' : exercise.title;
    reply += '\n\n' + title + '\n' + direction + '\n' + sourceText.trim();
  } else if (quickPractice) {
    const prompt = (value.exercise as { prompt?: unknown } | undefined)?.prompt;
    if (typeof prompt !== 'string' || prompt.trim().length < 5 || prompt.length > 300 || /[\r\n]/u.test(prompt)
      || (language === 'en' && storyReplyLanguage(prompt) !== 'en')) {
      throw new ModelOutputError('剧情回答', 'Provide the requested short practice question in exercise.prompt, without its answer.');
    }
    reply += '\n\n' + (language === 'en' ? 'Quick practice' : '跟练') + '\n' + prompt.trim();
  }
  return { reply, sources: verifiedCitations };
}
