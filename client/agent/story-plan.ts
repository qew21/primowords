import { STORY_ENGLISH_PLAN } from './story-language';
import { focusStoryQuestion, memberTerms } from './story-focus';
import { isStoryRecommendation, selectStoryMemory, storyInterestTopic, storyPracticeRequest, storyTranslationExercise } from './story-memory';
import type { StorySession } from './story-model';
import { ModelOutputError, parsePlan } from './story-output';
import { PLAN_PROMPT } from './story-prompts';
import { explicitlyNamedQuest, literalStoryKeywords, storyKeywords } from './story-retrieval';
import type { OpenStoryScope } from './story-search';
import { checkActive, isStoryTurnComplete, type StoryScope } from './story-turn';

const CROSS_QUEST_EVIDENCE = /其他(?:任务|剧情|章节)|(?:后续|此前|前置|相邻|另一段)(?:的)?(?:任务|剧情|对白|章节)|\b(?:other|later|earlier|subsequent|following|neighboring)\s+(?:quests?|dialogue|chapters?|scenes?)\b/iu;
const TERM_ORIGIN_QUESTION = /(?:原本|最初|起初).{0,8}(?:含义|意思|指的|指什么)|\boriginal(?:ly)?\s+(?:meaning|mean|meant|refer|referred)\b/iu;
const BROAD_HISTORY_QUESTION = /(?:(?:介绍|讲讲|说说|梳理|概述|简述|回顾|追溯|了解).{0,20}?(?:历史|背景|起源|来历|由来|发展史|发展历程|演变|时间线|年代|前因后果|故事梗概|生平|身世|脉络)|(?:历史|背景|起源|来历|由来|发展史|发展历程|演变|时间线|年代|前因后果|故事梗概|生平|身世)(?:脉络|经过|发展)?(?:是什么|是怎样|如何|怎么发展|介绍|梳理|概述)?[？?。！!]*$|\b(?:history|historical\s+background|backstory|origins?|timeline|chronology|overview)\s+(?:of|for)\b|\b(?:tell\s+me|give\s+me|explain|describe|summari[sz]e|trace).{0,48}\b(?:history|background|origin|timeline|chronology|overview|backstory)\b)/iu;
const LANGUAGE_QUESTION = /(?:怎么说|如何说|英语|英文|翻译|发音|词义|意思是|什么意思|meaning\s+of|translate|translation|pronounc\w*)/iu;

function requiresHistoricalExpansion(question: string, scope: StoryScope) {
  return scope.kind === 'version' && !LANGUAGE_QUESTION.test(question) && BROAD_HISTORY_QUESTION.test(question);
}

export type StoryPlan = NonNullable<Awaited<ReturnType<typeof planStoryTurn>>>;

export async function planStoryTurn(session: StorySession, local: OpenStoryScope) {
  const { input, dependencies, english, scopeKey, askWithValidation, recordTool } = session;
  const { question, anchor, scope, previous, memory, onStep, signal } = input;
  const { allowed, current, range } = local;
  const history = previous.filter(turn => !turn.practice && isStoryTurnComplete(turn)
    && turn.scopeKey === scopeKey && turn.anchorItemId === anchor?.itemId).slice(-4);
  const previousTopics = history.map(turn => ({ question: turn.question,
    taskTitles: (turn.sources ?? []).map(source => source.title),
    speakers: (turn.sources ?? []).map(source => source.speaker).filter(Boolean),
  }));
  const conversationHistory = history.map(turn => ({
    question: turn.question, reply: turn.reply.slice(0, 2000),
    replyTruncated: turn.reply.length > 2000, evidence: false,
  }));
  const catalog = scope.kind === 'version' && dependencies.readQuestSummaries ? await dependencies.readQuestSummaries() : [];
  const scopedSummaries = catalog.filter(quest => allowed.includes(quest.version));
  const named = scopedSummaries.filter(quest => explicitlyNamedQuest(question, quest.title)).slice(0, 3);
  const historicalQuestion = !named.length && requiresHistoricalExpansion(question, scope);
  const crossQuest = scope.kind === 'version' && named.length > 0 && CROSS_QUEST_EVIDENCE.test(question);
  const literal = literalStoryKeywords(question);
  onStep?.('plan_search');
  const planned = await askWithValidation([
    { role: 'system', content: english ? STORY_ENGLISH_PLAN : PLAN_PROMPT },
    { role: 'user', content: JSON.stringify({ question, range, currentTask: current?.title, previousTopics, conversationHistory }) },
  ], { response_format: { type: 'json_object' } }, '关键词分析', output => {
    const parsed = parsePlan(output.content);
    if (historicalQuestion && !storyKeywords([...literal.terms, ...parsed.keywords]).length) {
      throw new ModelOutputError('关键词分析', '宽泛历史问题没有提取到可检索的人名、地名或主题词。');
    }
    return parsed;
  });
  const plan = planned.value;
  const historicalExpansionRequired = historicalQuestion
    || (!named.length && scope.kind === 'version' && plan.intent === 'story' && TERM_ORIGIN_QUESTION.test(question));
  const recommendation = scope.kind === 'version' && !named.length && !plan.usePrevious && (isStoryRecommendation(question) || plan.recommendStory);
  const savedMemory = selectStoryMemory(memory, {
    interest: Boolean(recommendation),
    english: english || plan.intent === 'language' || plan.practiceEnglish === true,
  });
  const interest = savedMemory?.interest ?? [];
  if (recommendation && !interest.length) {
    recordTool({ name: 'plan_search', status: 'ok', input: JSON.stringify({ question }),
      output: JSON.stringify({ intent: plan.intent, recommendStory: true, keywords: [] }) });
    return null;
  }
  const learning = plan.intent === 'language' || plan.practiceEnglish === true;
  const practiceRequest = learning ? storyPracticeRequest(question) : undefined;
  const exercise = learning && practiceRequest !== 'skip' ? storyTranslationExercise(question, savedMemory?.english ?? []) : undefined;
  const quickPractice = !exercise && practiceRequest === 'quick';
  if (savedMemory) recordTool({ name: 'saved_memory', status: 'ok', input: '{}', output: JSON.stringify(savedMemory) });
  const recent = plan.recent || literal.recent;
  const plot = recommendation ? interest.length > 0 : named.length > 0 || plan.intent === 'story' || literal.recent || historicalExpansionRequired;
  const seeds = storyKeywords(recommendation ? interest.map(storyInterestTopic) : !plot && !current && plan.intent === 'language'
    ? [] : [...literal.terms, ...plan.keywords]);
  const canFocus = plan.intent === 'story' && !learning && !named.length && !recommendation && !recent && !historicalExpansionRequired;
  const requested = canFocus ? focusStoryQuestion(question, plan.focus) : undefined;
  const labels = canFocus && requested !== 'cause' ? memberTerms(question, seeds, requested === 'members') : [];
  const focus = requested ?? (labels.length ? 'members' : undefined);
  const aliases = await Promise.all(seeds.slice(0, 5).map((term) => dependencies.lookupTerm(term)));
  checkActive(signal);
  const aliasGroups = aliases.flatMap((term, i) => term ? [storyKeywords([term.zh, term.en, seeds[i]])] : []);
  const terms = storyKeywords([...labels, ...seeds, ...aliasGroups.flat()]);
  const planTrace = { intent: plan.intent, keywords: terms, recent, usePrevious: plan.usePrevious,
    focus,
    aliases: [...new Set(aliases.flatMap(term => term ? [term.zh + ' / ' + term.en] : []))] };
  recordTool({ name: 'plan_search', status: 'ok', input: JSON.stringify({ question }), output: JSON.stringify(planTrace) });

  return {
    plan, planTrace, terms, seeds, focus, aliasGroups, literal, recent, plot, historicalExpansionRequired, recommendation, crossQuest, named,
    scopedSummaries, history, previousTopics, conversationHistory, savedMemory, practiceRequest, exercise, quickPractice,
  };
}
