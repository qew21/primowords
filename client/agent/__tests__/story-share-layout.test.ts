import { bodyWidth, layoutStoryShare, styles, wrapParagraph } from '../story-share-layout';

const width = (text: string) => Array.from(text).length;
const measure = (_font: string, text: string) => width(text) * 12;

test('keeps Chinese punctuation, whole English words and citation numbers on a line when possible', () => {
  const lines = wrapParagraph('她说：“Thank you!” 见原文[12]。', 9, width);
  expect(lines.every(line => width(line) <= 9 && !/^[。”!]/u.test(line) && !/“$/u.test(line))).toBe(true);
  expect(lines.join('|')).toContain('Thank');
  expect(lines.join('|')).toContain('[12]');
  expect(lines.join('').replace(/ /g, '')).toBe('她说：“Thankyou!”见原文[12]。');
});

test('long unspaced tokens and emoji can wrap without splitting a grapheme', () => {
  const phrase = 'uninterrupted'.repeat(6) + '👩‍🎓'.repeat(5);
  const lines = wrapParagraph(phrase, 10, width);
  expect(lines.join('')).toBe(phrase);
  expect(lines.every(line => width(line) <= 10 && !line.replaceAll('👩‍🎓', '').includes('‍'))).toBe(true);
});

test('pages preserve the entire response, hidden inputs, labels and numbered sources', () => {
  const paragraphs = ['开头', '中'.repeat(2400), '结尾[1]。'];
  const pages = layoutStoryShare({
    english: false, practice: false, reply: paragraphs.join('\n\n'),
    sources: [{ title: '原文', numbers: [1] }],
  }, measure);
  expect(pages.length).toBeGreaterThan(2);
  expect(pages.every(page => page.blocks[0].label === 'AI 回答')).toBe(true);
  const blocks = pages.flatMap(page => page.blocks);
  expect(blocks.every(block => block.lines.length && block.lines.every(line =>
    measure('', line) <= bodyWidth - styles[block.kind].inset))).toBe(true);
  expect(blocks.filter(block => block.kind === 'reply').flatMap(block => block.lines).join('')).toBe(paragraphs.join(''));
  expect(blocks.some(block => block.kind === 'prompt' || block.kind === 'learner')).toBe(false);
  expect(blocks.at(-1)?.lines).toEqual(['[1]  原文']);
});

test('keeps a short source caption with a full page of AI text', () => {
  const pages = layoutStoryShare({
    english: false, practice: false, reply: '学'.repeat(Math.floor(bodyWidth / 12) * 20),
    sources: [{ title: '随风而来的骑士', numbers: [1] }],
  }, measure);
  expect(pages).toHaveLength(1);
  expect(pages[0].blocks.at(-1)?.label).toBe('任务出处');
});

test('only emphasizes separate English examples from bilingual practice', () => {
  const pages = layoutStoryShare({
    english: false, practice: true, prompt: 'What was the warning?', learner: 'She warn them.',
    reply: '这里用 warns。\n\nShe warns them about a dragon.', sources: [],
  }, measure);
  expect(pages[0].blocks.map(b => b.kind)).toEqual(['prompt', 'learner', 'reply', 'example']);
});
