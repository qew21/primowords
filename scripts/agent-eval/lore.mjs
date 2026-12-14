import assert from 'node:assert/strict';
import { createRetrievalRuntime } from './runtime.mjs';

const [directory, mode, ...rest] = process.argv.slice(2);
assert.ok(directory && (!mode || mode === '--packaged-worker') && !rest.length,
  'Usage: node scripts/agent-eval/lore.mjs <trusted edge-search-data/revision directory> [--packaged-worker]');
const runtime = createRetrievalRuntime(directory, Boolean(mode));
const through = '7.2.0';
const pillars = ['赫里沙夫', '索贝克', '图特', '赫曼努比斯', '谢斯芬赫', '贝努', '阿佩普', '擅自将草龙王列为七柱'];
const motive = ['骗过天理', '预言', '身份被戳穿'];
const groupEvidence = [402110714, 402110715, 402110723, 402110724, 130360409, 60380117, 30361557, 60340320];
const cases = [
  ['typo.zh', '介绍一下赤王八柱', ['赤王八柱'], ['七柱', ...pillars]],
  ['follow.zh', '七柱是具体哪几位？', ['七柱', '赤王', '八柱'], pillars],
  ['group.zh', '七柱具体都有谁？', ['赤王七柱'], pillars],
  ['group.en', 'Who are the Seven Pillars of King Deshret?', ['King Deshret', 'Seven Pillars of King Deshret'],
    ['Heryshaf', 'Sobek', 'Thoth', 'Hermanubis', 'Shesepankh', 'Bennu', 'Apep']],
  ['sinners.zh', '坎瑞亚的五大罪人分别是谁？', ['五大罪人', '坎瑞亚'], ['海洛塔帝', '维瑟弗尼尔', '莱茵多特', '苏尔特洛奇', '雷利尔']],
  ['sinners.en', 'Who are the Five Sinners of Khaenri’ah?', ['Five Sinners', "Khaenri'ah"],
    ['Hroptatyr', 'Vedrfolnir', 'Rhinedottir', 'Surtalogi', 'Rerir']],
  ['schools.zh', '雷电五传分别是哪五个流派？', ['雷电五传', '流派'], ['天目、经津、一心、百目、千手']],
  ['cause.zh', '为什么芙宁娜必须一直扮演水神，不能说出秘密？', ['芙宁娜', '扮演水神', '秘密', '预言'], motive],
  ['split.zh', '为什么芙宁娜必须一直扮演水神，不能说出秘密？', ['芙宁娜', '扮演', '水神', '秘密'], motive],
  ['implicit.zh', '芙宁娜为什么不肯说出真相？', ['芙宁娜', '真相', '水神'], motive],
  ['cause.en', "Why couldn't Furina tell anyone her secret?", ['Furina', 'Hydro Archon', 'secret', 'prophecy'],
    ['Heavenly Principles', 'prophecy', 'identity']],
];

console.log('Offline retrieval only.', runtime.revision, 'Through', through, mode ?? 'working-tree quest search');
let first;
for (const [id, question, keywords, expected] of cases) {
  const language = id.split('.')[1];
  const follow = id === 'follow.zh';
  let selected;
  const requestModel = async ({ messages }) => {
    const data = JSON.parse(messages[1].content);
    if (!data.plan) return { content: JSON.stringify({ intent: 'story', keywords, recent: false, usePrevious: follow }) };
    if (follow) assert.equal(data.conversationHistory.at(-1).question, first.question);
    // Score only the text actually sent to the final answer on the FIRST search.
    // Neither the prior reply nor diagnostic metadata may satisfy these checks.
    const lines = data.initial.passages.flatMap(p => p.lines ?? []);
    const required = /^(typo|follow|group)\./u.test(id) ? groupEvidence
      : id.startsWith('sinners.') ? [80200142] : id.startsWith('schools.') ? [30300208]
        : [40240228, 40240231, 40240526, 40240527];
    selected = required.map(dialogue => {
      const line = lines.find(row => row.itemId.endsWith('-' + dialogue));
      assert.ok(line, id + ' missing dialogue ' + dialogue);
      return line;
    });
    for (const term of expected) {
      assert.ok(selected.some(row => row[language]?.includes(term)), id + ' missing from primary sources: ' + term);
    }
    const markers = [...new Set(selected.map(row => '[' + row.id + ']'))].join('');
    const reply = (language === 'en' ? 'Evidence found.' : '已找到原文。') + markers;
    return { content: JSON.stringify({ status: 'answered', reply }) };
  };
  const turn = await runtime.runStoryTurn({
    question, model: 'offline', anchor: null, previous: follow ? [first] : [], signal: new AbortController().signal,
    scope: { kind: 'version', through }, access: { archiveAccess: true, accessThroughVersion: through },
  }, { ...runtime.browserStoryAgent, requestModel });
  assert.equal(turn.requests.length, 2);
  for (const line of selected) {
    const source = turn.sources.find(row => row.id === line.id);
    assert.ok(source?.dialogId && source.en && source.zh && source.itemId === line.itemId && source[language] === line[language], id);
  }
  const { recall } = JSON.parse(turn.tools.find(row => row.name === 'search_dialogue').output);
  assert.ok(recall.loadedTasks <= 48, id);
  console.log('PASS', id, expected.length, 'checks,', recall.loadedTasks, 'tasks, sources', turn.sources.map(s => s.dialogId).join(','));
  first ??= turn;
}
