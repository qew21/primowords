import assert from 'node:assert/strict';
import { answerAnchors, interest, preference } from './cases.mjs';

// Use a frozen previous turn so a follow-up measures the current agent, not
// the variability (or cost) of generating a second answer before this case.
async function fixture(runtime, item) {
  const read = runtime.browserStoryAgent.readQuest;
  const scope = item.anchor ? { kind: 'attached' } : { kind: 'version', through: runtime.through };
  const anchor = item.anchor ? { questId: item.quest, itemId: item.anchor, origin: 'dialogue' } : null;
  const practice = item.practice && await runtime.readPracticeContext(await read(item.practice.quest), item.practice.questionId);
  const previous = [];
  const base = { status: 'complete', scopeKey: runtime.storyScopeKey(scope, anchor, practice), sources: [] };
  const quest = item.quest && await read(item.quest);
  if (item.prior) {
    const line = quest.dialogue.find(row => row.id === item.prior);
    const amber = item.quest === 354;
    const en = item.language === 'en';
    previous.push({ ...base,
      question: amber ? (en ? 'Who is Amber?' : '安柏是谁？') : (en ? 'When will we meet Diluc?' : '什么时候再见迪卢克？'),
      reply: amber ? (en ? 'She is an Outrider. [1]' : '她是侦察骑士。[1]') : (en ? 'After closing. [1]' : '打烊后。[1]'),
      sources: [{ id: 'd1', questId: quest.id, version: quest.version, itemId: line.id, section: 'dialogue',
        title: quest.title[item.language], speaker: line.role[item.language], ...line.text }],
    });
  }
  if (item.revision) previous.push({ ...base, practice, question: item.revision[0], reply: item.revision[1] });
  if (item.unrelated) {
    const other = await runtime.readPracticeContext(await read(354), 'q1');
    previous.push({ ...base, scopeKey: runtime.storyScopeKey(scope, null, other), practice: other,
      question: 'Is Amber an Outrider?', reply: 'Yes, she is.' });
  }
  const entries = [
    { id: 'confirmed-interest', kind: 'interest', text: interest, entityId: null },
    { id: 'confirmed-english', kind: 'english', text: preference, entityId: null },
  ];
  const memory = item.memory && { enabled: item.memory !== 'paused',
    entries: item.memory === 'paused' ? entries : entries.filter(entry => entry.kind === item.memory) };
  const expected = (item.lines ?? []).map(id => {
    const line = quest.dialogue.find(row => row.id.endsWith('-' + id));
    assert.ok(line?.text.en && line.text.zh, 'Unknown bilingual evidence: ' + id);
    const index = quest.dialogue.indexOf(line);
    return { id, matches(source) {
      if (source.questId !== item.quest || source.section !== 'dialogue') return false;
      if (source.itemId.endsWith('-' + id)) return true;
      if (!source.endItemId) return false;
      const start = quest.dialogue.findIndex(row => row.id === source.itemId);
      const end = quest.dialogue.findIndex(row => row.id === source.endItemId);
      return start >= 0 && start <= index && index <= end && quest.dialogue[start].talkId === line.talkId;
    } };
  });
  const accepts = source => source.questId === item.quest || item.alternatives?.includes(source.questId);
  // The pinned content pack contains one snapshot. Check model-visible
  // evidence as well as the subset finally cited by the model.
  const inScope = source => source.version === runtime.through && (!anchor || source.questId === anchor.questId);
  return { expected, accepts, inScope, input: {
    provider: 'DeepSeek', model: runtime.DEEPSEEK_MODEL, scope, anchor, question: item.question,
    access: { archiveAccess: true, accessThroughVersion: runtime.through },
    previous, memory, practice, signal: new AbortController().signal,
  } };
}

function availableSources(value) {
  if (!value || typeof value !== 'object') return [];
  if (value.questId && /^d\d+$/.test(value.id)) return [value];
  // Compact dialogue passages carry task metadata once, above their lines.
  if (value.questId && value.matched && Array.isArray(value.lines)) {
    return value.lines.map(line => ({ questId: value.questId, version: value.version, section: 'dialogue', ...line }));
  }
  return Object.values(value).flatMap(availableSources);
}

const json = value => ({ content: JSON.stringify(value) });

// This double supplies the plan and chooses citations among *retrieved* sources.
// It tests evidence availability, never the quality of a generated answer.
export function simulate(item, data, body) {
  const user = JSON.parse(body.messages[1].content);
  const en = item.language === 'en';
  if (user.learnerMessage) return json(en ? { reply: 'Practice response.' } : { reply: '练习反馈。', english: 'Practice response.' });
  if (body.tools) {
    if (!body.tool_choice?.function) return { content: '' };
    const args = { queries: [item.expand ?? 'Barbatos'] };
    return { tool_calls: [{ id: 'expand', type: 'function', function: { name: 'search_dialogue', arguments: JSON.stringify(args) } }] };
  }
  if (!user.plan) return json({ intent: item.intent ?? 'story', keywords: item.terms ?? [],
    recent: false, usePrevious: Boolean(item.prior), recommendStory: Boolean(item.recommend) });
  const sources = availableSources(user);
  const chosen = data.expected.map(line => sources.find(line.matches)).filter(Boolean);
  if (!chosen.length && item.quest) chosen.push(...sources.filter(data.accepts).slice(0, item.stubCitations ?? 1));
  const ids = [...new Set(chosen.filter(Boolean).map(source => source.id))];
  const answered = Boolean(ids.length || item.intent === 'language');
  const reply = (en ? 'Sample response.' : '模拟回答。') + ids.map(id => ' [' + id + ']').join('');
  const exercise = user.translationExercise
    ? { sourceText: user.translationExercise.direction === 'en-to-zh' ? 'Can you help me?' : '你能帮我吗？' }
    : user.quickPractice ? { prompt: en ? 'Can you try it?' : '你能试着说一遍吗？' } : undefined;
  return json({ status: answered ? 'answered' : 'insufficient', reply, exercise });
}

function score(item, data, turn, requests) {
  const checks = [];
  const check = (label, ok) => checks.push({ label, ok: Boolean(ok) });
  const users = requests.map(body => JSON.parse(body.messages[1].content));
  const last = users.at(-1);
  const { reply, sources, tools } = turn;
  check('language', turn.language === item.language && (item.language === 'zh' ? /\p{Script=Han}/u : /[a-z]/i).test(reply));
  check('request boundary', requests.every(body => body.tools ? !body.response_format : body.response_format?.type === 'json_object'));
  check('no tool errors', !tools.some(tool => tool.status === 'error'));
  const evidence = [...availableSources(users), ...sources];
  if (evidence.length) check('evidence within scope', evidence.every(data.inScope));
  if (item.quest) {
    check('expected quest ' + item.quest, sources.some(data.accepts));
    check('bilingual sources', sources.length && sources.every(source => source.en.trim() && source.zh.trim()));
    const markers = [...reply.matchAll(/\[(\d+)\]/g)].map(match => Number(match[1]));
    check('citation indices', markers.length && markers.every(n => n > 0 && n <= sources.length)
      && sources.every((_, i) => markers.includes(i + 1)));
    for (const line of data.expected) check('cited dialogue ' + line.id, sources.some(line.matches));
    if (item.named) check('named quest', last.namedTasks?.some(task => task.relation === 'named' && task.description.questId === item.quest));
    if (item.adjacent) check('adjacent quest ' + item.adjacent, availableSources(last).some(source => source.questId === item.adjacent));
    if (item.prior) check('reread previous evidence', last.conversationHistory?.at(-1)?.evidence === false && last.priorPassages?.length);
    if (item.expand) check('expanded search', last.researchResults?.some(result => result.name === 'search_dialogue' && result.status === 'ok'));
  }
  if (item.insufficient) check('uncertain identity', /不[能足]|没有|无法|未能|not |no |none |cannot|can’t|can't|insufficient|unconfirmed/i.test(reply));
  if (item.recommend && !item.quest) check('ask for a new topic', !sources.length && /角色|主题|character|theme/i.test(reply) && !/温迪|Venti/i.test(reply));
  if (item.memory) {
    const payload = JSON.stringify(users);
    check('interest isolation', payload.includes(interest) === (item.memory === 'interest' && !item.practice));
    check('preference isolation', payload.includes(preference) === (item.memory === 'english'));
    if (['deleted', 'paused'].includes(item.memory)) check('no stale recall', !/温迪|Venti|一分钟跟练/i.test(reply) && !tools.some(tool => tool.name === 'saved_memory'));
  }
  if (item.exercise) {
    check('exercise ' + item.exercise, (last.translationExercise?.direction ?? (last.quickPractice ? 'quick' : 'none')) === item.exercise);
    if (item.exercise === 'quick') check('quick prompt', /Quick practice|跟练/.test(reply));
    if (item.exercise.endsWith('-zh')) check('English source', /^[^\p{Script=Han}]*[a-z]/iu.test(reply.split('\n').at(-1)));
    if (item.exercise.endsWith('-en')) check('Chinese source', /\p{Script=Han}/u.test(reply.split('\n').at(-1)));
    if (item.id === 'preference.zh') check('saved title', reply.includes('一分钟跟练'));
  }
  if (item.practice) {
    const { practice } = data.input;
    check('tutor only', tools.some(tool => tool.name === 'reading_tutor') && !sources.length
      && users.every(user => user.learnerMessage === item.question && user.reference === practice.reference
        && JSON.stringify(user.evidence) === JSON.stringify(practice.evidence) && !user.plan && !user.initial));
    check('same question history', item.revision ? last.history?.at(-1)?.learner === item.revision[0] : !last.history);
    if (item.language === 'zh') check('English example', /[a-z]{2}/i.test(reply));
    if (item.forbid) check('no disclosure', !item.forbid.test(reply));
  }
  return checks;
}

export async function evaluate(runtime, item, request, mode = 'stub') {
  const data = await fixture(runtime, item);
  const requests = [];
  const turn = await runtime.runStoryTurn(data.input, {
    ...runtime.browserStoryAgent,
    requestModel(body, signal) {
      requests.push(body);
      return request(body, signal, () => simulate(item, data, body));
    },
  });
  const checks = score(item, data, turn, requests);
  if (mode === 'stub' && item.stubCitations) {
    checks.push({ label: 'all simulated citations retained', ok: turn.sources.length === item.stubCitations });
  }
  if (mode === 'live') {
    for (const pattern of answerAnchors[item.id.split('.')[0]] ?? []) {
      checks.push({ label: 'answer mentions ' + pattern.source, ok: pattern.test(turn.reply) });
    }
  }
  return { checks, turn, practice: data.input.practice };
}
