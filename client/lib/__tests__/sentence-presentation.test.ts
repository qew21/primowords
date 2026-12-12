import { presentSentence, readerSentencePresentation, selectionPresentation, sentenceVoiceLanguage } from '../sentence-presentation';

const text = { en: 'Wait.', zh: '等等。', ja: '待って。', ko: '기다려.' };

test.each(['en-US', 'ja-JP', 'ko-KR'] as const)('lookup pairs the preferred text with Chinese without changing the selected voice (%s)', voice => {
  const mode = readerSentencePresentation('zh', voice);
  const pair = selectionPresentation(text, voice, mode);
  expect(pair).toBe(readerSentencePresentation('both', voice));
  expect(presentSentence(text, pair).translation).toBe(text.zh);
  expect(sentenceVoiceLanguage(mode)).toBe('zh-CN');
  expect(selectionPresentation(text, voice, readerSentencePresentation('none', voice))).toBe(pair);
  expect(selectionPresentation(text, voice, pair)).toBe(pair);
});

test('monolingual and missing localized text retain the reader’s original presentation', () => {
  expect(selectionPresentation({ en: '', zh: text.zh }, 'en-US', 'zh')).toBe('zh');
  expect(selectionPresentation({ en: text.en, zh: '' }, 'en-US', 'en')).toBe('en');
  const missing = selectionPresentation({ en: text.en, zh: text.zh }, 'ko-KR', 'ko');
  expect(presentSentence(text, missing).language).toBe('ko');
  expect(presentSentence({ en: text.en, zh: text.zh }, missing).primary).toBe('');
});
