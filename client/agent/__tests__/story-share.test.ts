import { storyShareContent } from '../story-share';
import type { StorySource, StoryTurn } from '../story-turn';

const turn: StoryTurn = {
  status: 'complete', question: 'Why does Amber offer an escort?', reply: 'A dragon was sighted nearby. [1]',
  scopeKey: 'version:≤1.4.0', provider: 'private provider', model: 'private model',
  requests: [[{ role: 'system', content: 'private instructions' }]],
  tools: [{ name: 'saved_memory', status: 'ok', input: 'private input', output: 'private memory' }],
};
const source: StorySource = {
  questId: 354, title: 'Wind-Riding Knight', id: 'd15', itemId: '35404-3540415', version: '≤1.4.0',
  en: 'English evidence', zh: '中文证据', speaker: 'Amber', dialogId: 3540415,
};

test('exports only the selected question, reply and task titles with their original citation indices', () => {
  const reply = 'One [1], two [2].\n\nThree [3] and four [4].';
  const sources = [
    source, { ...source, questId: 355 }, { ...source, id: 'd20' }, { ...source, title: '随风而来的骑士' },
  ];
  const content = storyShareContent({ ...turn, sources, reply }, true);
  expect(content).toStrictEqual({
    english: true, practice: false, prompt: turn.question, reply,
    sources: [
      { title: source.title, numbers: [1, 3] },
      { title: source.title, numbers: [2] },
      { title: '随风而来的骑士', numbers: [4] },
    ],
  });
});

test('hiding input removes the question and keeps the saved language and legacy source', () => {
  expect(storyShareContent({ ...turn, status: undefined, language: 'zh', source }, false)).toStrictEqual({
    english: false, practice: false, reply: turn.reply, sources: [{ title: source.title, numbers: [1] }],
  });
  expect(storyShareContent({ ...turn, reply: 'A short answer.' }, false).sources).toEqual([]);
});

test('the practice prompt stays visible independently of the learner response and no answer key is shared', () => {
  const practice = {
    questId: 354, questTitle: source.title, questionId: 'q2', question: 'What does Amber warn them about?',
    reference: 'Private answer key', evidence: ['Private evidence'], translation: '题目译文',
  };
  const answer = {
    ...turn, practice, sources: [source], question: 'She warns them about a 龙.',
    reply: '这里可以用 dragon。\n\nShe warns them about a dragon.',
  };
  const expected = {
    english: false, practice: true, prompt: practice.question, reply: answer.reply,
    sources: [{ title: practice.questTitle, numbers: [] }],
  };
  expect(storyShareContent(answer, true)).toStrictEqual({ ...expected, learner: answer.question });
  expect(storyShareContent(answer, false)).toStrictEqual(expected);
});

test.each<Partial<StoryTurn>>([{ status: 'pending' }, { status: 'failed' }, { reply: '   ' }])(
  'rejects a turn without a finished answer %p', overrides => {
    expect(() => storyShareContent({ ...turn, ...overrides }, true)).toThrow();
  },
);
