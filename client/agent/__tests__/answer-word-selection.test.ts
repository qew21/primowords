import { answerWordSelection } from '../answer-word-selection';

test('preselects the held occurrence in a mixed-language paragraph and removes only valid citations', () => {
  const text = 'A different paragraph.\n  说 “gain power” [1][2]，也能说 “receive power” [7].\nTry it!';
  const selection = answerWordSelection(text, 2, text.lastIndexOf('power'));
  const en = '说 “gain power”，也能说 “receive power” [7].';
  expect(selection).toEqual({ en, zh: '', initialWordOffset: en.lastIndexOf('power') });
});

test('locates a word in a later sentence of a long response, with no invented quest or audio', () => {
  const text = 'More examples here. '.repeat(25) + 'Try “she gains the power.” [1]';
  expect(answerWordSelection(text, 1, text.indexOf('gains'))).toEqual({
    en: 'Try “she gains the power.”', zh: '', initialWordOffset: 'Try “she '.length,
  });
});

test('keyboard lookup keeps all paragraphs and literal bracketed numbers in an uncited answer', () => {
  const text = '选择 [1] 的英文说法。\nTry the second one.';
  expect(answerWordSelection(text, 0)).toEqual({ en: text, zh: '' });
});
