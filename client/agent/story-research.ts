import { matchesQuestSearchText } from '../lib/quest-search';
import { createStoryEvidence } from './story-evidence';
import { STORY_ENGLISH_RESEARCH } from './story-language';
import type { StorySession } from './story-model';
import { ModelOutputError, readJson, readToolCalls } from './story-output';
import type { StoryPlan } from './story-plan';
import { ENGLISH_STORY_TOOLS, RESEARCH_PROMPT, STORY_TOOLS } from './story-prompts';
import { storyKeywords, storyTaskFields } from './story-retrieval';
import { createStorySearch, type OpenStoryScope } from './story-search';
import { checkActive, type Message, type StorySource, type StoryToolTrace } from './story-turn';

class StoryToolInputError extends Error {}

export async function collectStoryEvidence(session: StorySession, local: OpenStoryScope, planning: StoryPlan, sources: Map<string, StorySource>) {
  const { input: { question, scope, anchor, onStep, preference }, recordTool, english } = session;
  const { allowed, current, loadQuest, range } = local;
  const {
    plan, planTrace, terms, seeds, literal, recent, plot, historicalExpansionRequired, recommendation, crossQuest, named,
    scopedSummaries, history, previousTopics, conversationHistory, savedMemory, exercise, quickPractice,
  } = planning;
  const evidence = createStoryEvidence(sources, allowed, english, historicalExpansionRequired);
  const { passage, referencedPassage, namedTaskEvidence } = evidence;
  const lookup = createStorySearch(session, local, evidence, planning);

  const historySources = plan.usePrevious
    ? history.slice(-2).flatMap(turn => turn.sources ?? []).filter(source =>
      allowed.includes(source.version) && (scope.kind === 'version' || source.questId === anchor?.questId)).slice(-2)
    : [];
  const priorPassages = [];
  for (const source of historySources) {
    const quest = await loadQuest(source.questId);
    priorPassages.push(referencedPassage(quest, source, terms));
  }
  // A quoted phrase in a follow-up can be a request about the previous line.
  // Skip a global search only when every literal already occurs in the reread evidence.
  const priorCoversLiterals = priorPassages.length > 0 && !plan.keywords.length && !recent
    && !historicalExpansionRequired && !plan.research && literal.terms.every(term =>
      Array.from(sources.values()).some(source => matchesQuestSearchText(source.en, term) || matchesQuestSearchText(source.zh, term)));
  const attached = anchor && current ? passage(current, current.dialogue.findIndex(line => String(line.id) === anchor.itemId)) : null;

  let initial = null;
  const namedTasks = [];
  const interestTasks = recommendation ? scopedSummaries.filter(quest =>
    storyKeywords(Object.values(quest.title)).some(title => seeds.includes(title))).slice(0, 6) : [];
  if (named.length) {
    onStep?.('read_named_tasks');
    const relations = new Map<number, 'named' | 'before' | 'after'>();
    for (const quest of named) relations.set(quest.id, 'named');
    for (const quest of named) {
      const previous = scopedSummaries.find(candidate => candidate.seriesKey && candidate.seriesKey === quest.seriesKey
        && candidate.suggestedNextQuestIds?.[0] === quest.id);
      const before = previous?.id ?? quest.prerequisiteQuestIds?.[0];
      const after = quest.suggestedNextQuestIds?.[0];
      const scoped = (id: number) => scopedSummaries.some(candidate => candidate.id === id);
      if (before !== undefined && !relations.has(before) && scoped(before)) relations.set(before, 'before');
      if (after !== undefined && !relations.has(after) && scoped(after)) relations.set(after, 'after');
    }
    for (const [id, relation] of relations) namedTasks.push(namedTaskEvidence(await loadQuest(id), relation, terms, crossQuest));
    recordTool({ name: 'read_named_tasks', status: 'ok', input: JSON.stringify({ question, range }),
      output: JSON.stringify(namedTasks.map(task => ({ questId: task.description.questId, title: task.description.title, relation: task.relation }))) });
  } else if (interestTasks.length) {
    onStep?.('search_dialogue');
    const passages = [];
    for (const summary of interestTasks) {
      const quest = await loadQuest(summary.id);
      passages.push(passage(quest, null, 2, storyTaskFields(quest)[0], terms));
    }
    initial = { status: 'matches', matchedInterestTitles: true, passages };
    recordTool({ name: 'search_dialogue', status: 'ok', input: JSON.stringify({ keywords: seeds, range }), output: JSON.stringify(initial) });
  } else if (terms.length && !priorCoversLiterals) {
    onStep?.('search_dialogue');
    initial = await lookup.search(terms, 6, historicalExpansionRequired);
    recordTool({ name: 'search_dialogue', status: 'ok', input: JSON.stringify({ keywords: terms, range, recent }), output: JSON.stringify(initial) });
  } else if (plot && !attached && !priorPassages.length) {
    return null;
  }

  const initialEvidence = initial && { status: initial.status, passages: initial.passages,
    ...('matchedInterestTitles' in initial ? { matchedInterestTitles: initial.matchedInterestTitles } : {}) };
  const answerContext = { question, range, plan: planTrace, attached, priorPassages, initial: initialEvidence, namedTasks,
    savedMemory, translationExercise: exercise, quickPractice: quickPractice || undefined,
    previousQuestions: plan.usePrevious ? previousTopics.map(topic => topic.question) : undefined,
    conversationHistory: plan.usePrevious ? conversationHistory : undefined, preference: preference || undefined };
  const researchOptional = !recommendation && (crossQuest || (plan.research && !named.length && (plot || Boolean(attached))));
  return { answerContext, researchOptional, historicalExpansionRequired, lookup, evidence, loadQuest, terms };
}

type ResearchContext = NonNullable<Awaited<ReturnType<typeof collectStoryEvidence>>>;

// Keep the function-calling conversation separate from the final, JSON-only answer.
export async function runStoryResearch(session: StorySession, context: ResearchContext) {
  const { input: { onStep, signal }, english, askWithValidation, recordTool, tools } = session;
  const { answerContext, researchOptional, historicalExpansionRequired, lookup, evidence, loadQuest, terms } = context;
  const { search, searched } = lookup;
  const { sources, referencedPassage } = evidence;
  let historicalExpansionComplete = false;
  const researchResults: Array<{ name: string; status: 'ok' | 'error'; result: unknown }> = [];
  let messages: Message[] = [
    { role: 'system', content: english ? STORY_ENGLISH_RESEARCH : RESEARCH_PROMPT },
    { role: 'user', content: JSON.stringify({ ...answerContext,
      researchRequirement: historicalExpansionRequired
        ? (english ? 'Call search_dialogue with at least one new proper name, title, or place to check the background before answering.'
          : '回答前必须调用 search_dialogue 一次，至少包含一个本轮未检索过的专名、称号或地点；根据现有证据补查背景或更早事件。')
        : undefined }) },
  ];

  for (let step = 0; step < 2 && (historicalExpansionRequired || researchOptional); step += 1) {
    onStep?.('research');
    const mustExpand = historicalExpansionRequired && !historicalExpansionComplete;
    const searchTools = english ? ENGLISH_STORY_TOOLS : STORY_TOOLS;
    const result = await askWithValidation(messages, mustExpand
      ? { tools: [searchTools[0]], tool_choice: { type: 'function', function: { name: 'search_dialogue' } } }
      : { tools: searchTools, tool_choice: 'auto' }, '工具调用', output => {
        const calls = readToolCalls(output.tool_calls);
        if (mustExpand) {
          const searchCall = calls.find(call => call.function.name === 'search_dialogue');
          if (!searchCall) {
            throw new ModelOutputError('工具调用', '回答历史或背景问题前，必须先调用 search_dialogue，并使用本轮尚未搜索过的关键词补查。');
          }
          const args = readJson(searchCall.function.arguments, '工具调用');
          if (!Array.isArray(args.queries) || !args.queries.length || args.queries.length > 3
            || args.queries.some(query => typeof query !== 'string' || query.length > 48)
            || !storyKeywords(args.queries).some(term => !searched.has(term))) {
            throw new ModelOutputError('工具调用', '补查必须提供一至三个简短关键词，其中至少一个是本轮未搜索过的专名、称号或地点。');
          }
        }
        return calls;
      });
    const calls = result.value;
    if (!calls.length) break;
    messages = [...result.requestMessages, { role: 'assistant', content: null, tool_calls: calls }];
    for (const call of calls) {
      checkActive(signal);
      const { name, arguments: input } = call.function;
      onStep?.(name);
      let trace: StoryToolTrace;
      try {
        let args;
        try { args = readJson(input, '工具参数'); }
        catch { throw new StoryToolInputError('工具参数需要是有效的 JSON。'); }
        let result;
        let modelResult;
        if (name === 'read_dialogue_context') {
          const source = typeof args.sourceId === 'string' && sources.get(args.sourceId);
          if (!source) throw new StoryToolInputError('请选择本轮已返回的出处 ID。');
          const quest = await loadQuest(source.questId);
          result = referencedPassage(quest, source, terms, true);
        } else if (name === 'search_dialogue' && Array.isArray(args.queries) && args.queries.length && args.queries.length <= 3
          && args.queries.every(query => typeof query === 'string' && query.length <= 48)) {
          result = await search(args.queries, 3);
          modelResult = { status: result.status, keywords: result.keywords, passages: result.passages };
          if (historicalExpansionRequired && result.status !== 'already_searched') historicalExpansionComplete = true;
        } else throw new StoryToolInputError('使用可用工具，并提供一至三个简短检索词或有效出处 ID。');
        trace = { name, status: 'ok', input, output: JSON.stringify(result) };
        researchResults.push({ name, status: 'ok', result: modelResult ?? result });
      } catch (error) {
        if (!(error instanceof StoryToolInputError)) throw error;
        trace = { name, status: 'error', input, output: JSON.stringify({ error: error.message }) };
      }
      recordTool(trace);
      if (trace.status === 'error') researchResults.push({ name, status: 'error', result: JSON.parse(trace.output) });
      messages.push({ role: 'tool', content: trace.output, tool_call_id: call.id });
    }
    if (historicalExpansionComplete || tools.at(-1)?.status === 'ok') break;
  }
  return researchResults;
}
