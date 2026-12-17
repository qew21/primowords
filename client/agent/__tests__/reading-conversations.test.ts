import { conversationParams, latestThreadFor, newThreadId, practiceTarget, StoryLinkError, threadForRoute } from '../reading-conversations';

test('the reader resumes just this question while the directory resumes ordinary chat', () => {
  const first = practiceTarget('353', 'q1');
  const second = practiceTarget('353', 'q2');
  const threads = [
    { id: newThreadId('rehearsal', second) }, { id: newThreadId('story') },
    { id: newThreadId('first', first) }, { id: newThreadId('earlier', second) },
  ];
  expect(latestThreadFor(threads, first)).toBe('practice:353:q1:first');
  expect(latestThreadFor(threads, second)).toBe('practice:353:q2:rehearsal');
  expect(latestThreadFor(threads, practiceTarget('354', 'q1'))).toBeUndefined();
  expect(latestThreadFor(threads, practiceTarget())).toBe('story');
  expect(latestThreadFor(threads.filter(item => item.id !== 'story'))).toBeUndefined();
});

test.each([['353', 'q0'], ['-1', 'q1'], ['353', 'q7'], ['abc', 'q2'], ['353', undefined], [undefined, 'q1']])(
  'rejects an invalid practice link instead of starting a story session (%s, %s)', (quest, item) => {
    expect(() => practiceTarget(quest, item)).toThrow('练习链接');
  },
);

test('refreshing restores the selected thread or an explicitly fresh practice attempt', () => {
  const exercise = practiceTarget('353', 'q1')!;
  const earlier = newThreadId('earlier', exercise);
  const threads = [{ id: newThreadId('latest', exercise) }, { id: earlier }, { id: 'chat' }];
  const resolve = (params: ReturnType<typeof conversationParams>) =>
    threadForRoute(threads, practiceTarget(params.practiceQuest, params.practiceQuestion), params.conversation);

  expect(resolve(conversationParams(earlier, true, exercise))).toBe(earlier);
  expect(resolve(conversationParams('again', false, exercise))).toBeUndefined();
  expect(resolve(conversationParams('empty', false))).toBeUndefined();
  expect(resolve(conversationParams('chat', true))).toBe('chat');
  expect(() => resolve(conversationParams('deleted', true))).toThrow(StoryLinkError);
  expect(() => resolve(conversationParams(earlier, true, practiceTarget('353', 'q2')))).toThrow(StoryLinkError);
  expect(() => resolve(conversationParams(earlier, true))).toThrow(StoryLinkError);
});
