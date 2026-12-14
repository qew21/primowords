import { checkedReply, ModelOutputError } from '../story-output';
import { createStorySession } from '../story-model';
import type { StorySource } from '../story-turn';

const source: StorySource = {
  id: 'd1', questId: 8, itemId: '8-123', version: '1.0.0', title: '港口来信',
  speaker: '船长', dialogId: 123, zh: '队长到了。', en: 'The captain who led us here has arrived.',
};
const question = '队长和船员的名字是什么？';
const response = (reply: string) => JSON.stringify({ status: 'answered', reply: reply + '[d1]' });

function validate(reply: string, prompt = question, line = source, language: 'zh' | 'en' = 'zh') {
  return checkedReply(response(reply), new Map([[line.id, line]]), true, '1.0.0', undefined, false, language, prompt);
}

test.each([
  '不过，截图中的原文说的是“队长”，并没有交代名字。',
  '附件里写着队长已经抵达。',
  '从图片上可以看出船长认识这位队长。',
  '队长到了。其他人的名字分别是Who，还不清楚。',
  '下一站是 where？文中并未交代。',
])('requests a corrected response for a narrative slip: %s', reply => {
  expect(() => validate(reply)).toThrow(ModelOutputError);
});

test('the English correction requests a text attribution in English', () => {
  expect(() => validate('Your screenshot shows the captain.', 'What do we know about the captain?', source, 'en'))
    .toThrow('Only text was provided');
});

test.each([
  ['船长说“截图中显示了三条船”。', question],
  ['故事里附件中写着他的名字。', '信里的附件提到谁？'],
  ['我无法判断截图里写着什么。', question],
  ['截图中的原文提到了他。', '请解释截图中的原文。'],
  ['对应的疑问词是who。', '如何用英语提问？'],
  ['这里用 who。', '原文里用 who 还是 whom？'],
  ['团长叫Venti。', question],
  ['文中提到的机构是WHO。', question],
  ['他问的是“Who is that?”。', question],
  ['队长说的是 Who are you?', question],
])('keeps legitimate prose, quotes and language examples: %s', (reply, prompt) => {
  expect(validate(reply, prompt).reply).toBe(reply + '[1]');
});

test('permits a media reference in the actual source and a name recorded as a speaker', () => {
  expect(validate('图片上写着集合时间。', question, { ...source, zh: '图片上写着集合时间。' }).sources).toHaveLength(1);
  expect(validate('他叫How。', question, { ...source, speaker: 'How' }).sources).toHaveLength(1);
});

test('does not apply story prose checks to language requests or to the exercise', () => {
  const content = { status: 'answered', reply: '这里用 who。', exercise: { prompt: 'Who is that?' } };
  const sources = new Map([[source.id, source]]);
  expect(checkedReply(JSON.stringify(content), sources, false, '1.0.0', undefined, false, 'zh', question).reply).toBe('这里用 who。');
  expect(checkedReply(response('这里用 who。'), sources, true, '1.0.0', undefined, false, 'zh').sources).toHaveLength(1);
  expect(checkedReply(JSON.stringify({ ...content, reply: content.reply + '[d1]' }),
    sources, true, '1.0.0', undefined, true, 'zh', question).reply).toContain('Who is that?');
});

test('a stale answer that attributes evidence to an image is evicted and repaired once', async () => {
  const invalidateModelCache = jest.fn(async () => undefined);
  const session = createStorySession({
    question, model: 'test', scope: { kind: 'version', through: source.version },
    access: { archiveAccess: true, accessThroughVersion: source.version },
    previous: [], anchor: null, signal: new AbortController().signal,
  }, {
    readQuest: jest.fn(), readVersions: jest.fn(), lookupTerm: jest.fn(), searchCandidates: jest.fn(),
    invalidateModelCache,
    requestModel: async ({ messages }) => messages.length === 1
      ? { content: response('截图中的原文说的是队长。'), cacheStored: true, cacheHit: true, cacheKey: 'old' }
      : { content: response('船长提到队长到了。') },
  }, 'zh');
  const result = await session.askWithValidation([{ role: 'user', content: question }], {}, '剧情回答',
    output => checkedReply(output.content, new Map([[source.id, source]]), true, '1.0.0', undefined, false, 'zh', question));
  expect(result.value.reply).toBe('船长提到队长到了。[1]');
  expect(invalidateModelCache).toHaveBeenCalledWith('old');
  expect(session.requests).toHaveLength(2);
  expect(session.requests[1].at(-1)?.content).toContain('本轮只提供了文本资料');
});
