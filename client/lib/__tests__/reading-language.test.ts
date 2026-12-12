import { paragraphDisplay, readingLanguages } from '../reading-language';

test('reading and long-press details use the selected language', () => {
  const pair = { en: 'Wait.', zh: '稍等。' };
  expect(readingLanguages.map(item => paragraphDisplay(pair, item.mode))).toEqual(['zh', 'en', 'en-zh']);
});

test('unpaired paragraphs stay visible and empty paragraphs fail visibly', () => {
  for (const {mode} of readingLanguages) {
    expect(paragraphDisplay({en:'Go.'}, mode)).toBe('en');
    expect(paragraphDisplay({en:'',zh:'出发。'}, mode)).toBe('zh');
    expect(() => paragraphDisplay({en:' '}, mode)).toThrow('缺少正文');
  }
});
