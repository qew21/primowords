import { paragraphDisplay, readingLanguages } from '../reading-language';

jest.mock('@react-native-async-storage/async-storage', () => ({}));

test('the article uses the shared language tabs and the chosen display mode', () => {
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
