import { createElement } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { AppPreferenceContext, type AppPreferences } from '../../lib/app-preferences';
import { updateQuestWordStudy, updateSavedSentence } from '../../lib/api';
import { lookupWordKnowledge } from '../../lib/word-knowledge';
import { readOneHandedMode } from '../../lib/one-handed-mode';
import { saveQuestReaderFontSize } from '../../lib/quest-font-size';
import { SentenceWordPanel } from '../SentenceWordPanel';

jest.mock('../../extensions/speech', () => ({
  useFollowPanel: (_line: string, _target: unknown, close: () => void) => ({ back: close, open: jest.fn() }),
}));
jest.mock('react-native', () => ({
  Animated: {
    Value: class { setValue() {} }, ScrollView: 'ScrollView',
    timing: () => ({ start: jest.fn() }),
  },
  StyleSheet: { create: (styles: unknown) => styles }, Platform: { OS: 'web' },
  Modal: 'Modal', Text: 'Text', Pressable: 'Pressable', View: 'View', ScrollView: 'ScrollView',
  TouchableOpacity: 'TouchableOpacity', ActivityIndicator: 'ActivityIndicator',
}));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(async () => null), setItem: jest.fn(async () => undefined),
}));
jest.mock('expo-clipboard', () => ({}));
jest.mock('@expo/vector-icons/Ionicons', () => 'Ionicons');
jest.mock('../AppThemeProvider', () => ({ useAppTheme: () => ({ colors: {} }), useThemeStyles: () => ({}) }));
jest.mock('../../theme', () => ({ spacing: { md: 12 } }));
jest.mock('../WebContentDataGate', () => ({ WebContentDataGate: 'WebContentDataGate' }));
jest.mock('../WordKnowledge', () => ({ WordKnowledge: 'WordKnowledge' }));
jest.mock('../FavoriteIcon', () => ({ FavoriteIcon: 'FavoriteIcon' }));
jest.mock('../DialoguePlaybackButton', () => ({ DialoguePlaybackButton: 'DialoguePlaybackButton' }));
jest.mock('../ReaderControlIcon', () => ({ ReaderControlIcon: 'ReaderControlIcon' }));
jest.mock('../SavedVoiceAudioButton', () => ({ SavedVoiceAudioButton: 'SavedVoiceAudioButton' }));
jest.mock('../SentencePosterPreview', () => ({}));
jest.mock('../../lib/shared-sentence', () => ({}));
jest.mock('../../lib/export-sentence-poster', () => ({}));
jest.mock('../../lib/api', () => ({ updateQuestWordStudy: jest.fn(), updateSavedSentence: jest.fn() }));
jest.mock('../../lib/favorite-state', () => ({ favoriteValue: () => false }));
jest.mock('../../lib/one-handed-mode', () => ({ readOneHandedMode: jest.fn(async () => false) }));
jest.mock('../../hooks/useFavorites', () => ({ useFavorites: () => ({}) }));
jest.mock('../../hooks/useSavedSentences', () => ({ useSavedSentences: () => ({ sentences: {} }) }));
jest.mock('../../hooks/useWordPronunciation', () => ({ useWordPronunciation: () => ({ available: true, stop: jest.fn() }) }));
jest.mock('../../lib/quest-content-store', () => ({}));
jest.mock('../../lib/word-knowledge', () => ({ lookupWordKnowledge: jest.fn() }));
jest.mock('../../lib/sentence-tools', () => ({
  sentenceParts: () => [{ word: 'hello', text: 'hello' }, { text: ' ' }, { word: 'world', text: 'world' }],
  selectedSentencePhrase: () => null, lookupSentenceWord: () => ({ definition: 'greeting' }), MAX_SELECTED_WORDS: 20,
}));
jest.mock('../../../shared/standard-vocabulary', () => ({ isStandardVocabularyWord: () => true }));
jest.mock('../../../shared/ghosun-knowledge', () => ({ canonicalKnowledgeWord: (word: string) => word }));

test('reading preserves definitions, pronunciation and saved sentences while word actions follow the account switch', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const source = { kind: 'characterVoice', characterId: 'a', lineId: 'b' } as const;
  const panel = (wordStudyEnabled: boolean) => createElement(AppPreferenceContext.Provider, {
    value: { wordStudyEnabled, locale: 'en' } as AppPreferences,
  }, createElement(SentenceWordPanel, {
    sentence: { en: 'hello world', zh: '', savedSource: source, initialWordOffset: 0 }, onClose: jest.fn(),
  }));
  let view!: ReactTestRenderer;
  await act(async () => { view = create(panel(false)); });
  const buttons = (label: string) => view.root.findAllByProps({ accessibilityLabel: label });
  expect(view.root.findByProps({ scope: 'lexical' })).toBeDefined();
  expect(view.root.findByProps({ definition: 'greeting' })).toBeDefined();
  expect(lookupWordKnowledge).not.toHaveBeenCalled();
  expect(buttons('Play pronunciation of hello')).toHaveLength(1);
  expect(buttons('Save hello')).toHaveLength(0);
  expect(view.root.findByProps({ children: 'Speaking score' })).toBeDefined();
  expect(buttons('Previous sentence')).toHaveLength(0);
  expect(buttons('Next sentence')).toHaveLength(0);
  expect(view.root.findByProps({ testID: 'sentence-panel-sentence' }).props.onTouchStart).toBeUndefined();
  await act(async () => buttons('Save sentence')[0].props.onPress());
  expect(updateSavedSentence).toHaveBeenCalledWith('add', source);
  expect(updateQuestWordStudy).not.toHaveBeenCalled();
  await act(async () => { view.update(panel(true)); });
  expect(buttons('Save hello')).toHaveLength(1);
  expect(view.root.findByProps({ children: 'Speaking score' })).toBeDefined();
  await act(async () => view.root.findByProps({ children: 'world' }).props.onPress());
  expect(buttons('Save 2 selected words')).toHaveLength(1);
  expect(view.root.findByProps({ children: 'Speaking score' })).toBeDefined();
  await act(async () => { view.update(panel(false)); });
  expect(buttons('Save world')).toHaveLength(0);
  expect(buttons('Save 2 selected words')).toHaveLength(0);
  expect(view.root.findByProps({ children: 'Speaking score' })).toBeDefined();
  await act(async () => { view.unmount(); });
});

test('reader navigation updates the audio and clears the word without closing the panel', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  jest.mocked(readOneHandedMode).mockClear().mockResolvedValueOnce(true);
  jest.mocked(AsyncStorage.getItem).mockClear().mockResolvedValueOnce('18');
  const next = jest.fn(), previous = jest.fn(), close = jest.fn();
  const panel = (id: number) => createElement(AppPreferenceContext.Provider, {
    value: { wordStudyEnabled: false, locale: 'en' } as AppPreferences,
  }, createElement(SentenceWordPanel, {
    sentence: {
      en: 'hello world', zh: '', initialWordOffset: id === 1 ? 0 : undefined,
      quest: { questId: 9, version: '1', questTitle: 'Quest', section: 'dialogue', itemId: String(id), dialogId: id },
      playback: { dialogue: { id, language: 'en-US' } },
    },
    navigation: id === 1 ? { next } : { previous }, onClose: close,
  }));
  let view!: ReactTestRenderer;
  await act(async () => { view = create(panel(1)); });
  const button = (accessibilityLabel: string) => view.root.findByProps({ accessibilityLabel });
  const footer = view.root.findByProps({ testID: 'sentence-panel-footer' });
  expect(footer.findByProps({ accessibilityLabel: 'Previous sentence' })).toBeTruthy();
  expect(footer.findByProps({ accessibilityLabel: 'Next sentence' })).toBeTruthy();
  const sentence = view.root.findByProps({ testID: 'sentence-panel-sentence' });
  expect(sentence.findAllByProps({ locale: 'en' })).toHaveLength(0);
  expect(view.root.findByProps({ testID: 'sentence-panel-footer' }).findByProps({ locale: 'en' }).props.dialogue.id).toBe(1);
  expect(button('Previous sentence').props.disabled).toBe(true);
  expect(button('Next sentence').props.disabled).toBe(false);
  await act(async () => button('Next sentence').props.onPress());
  expect(next).toHaveBeenCalledTimes(1);
  await act(async () => { view.update(panel(2)); });
  expect(readOneHandedMode).toHaveBeenCalledTimes(1);
  expect(AsyncStorage.getItem).toHaveBeenCalledTimes(1);
  expect(view.root.findByProps({ testID: 'sentence-primary' }).props.style).toContainEqual({ fontSize: 18, lineHeight: 29 });
  expect(button('Next sentence').props.disabled).toBe(true);
  expect(button('Previous sentence').props.disabled).toBe(false);
  expect(view.root.findAllByProps({ definition: 'greeting' })).toHaveLength(0);
  expect(view.root.findByProps({ locale: 'en' }).props.dialogue.id).toBe(2);
  await act(async () => button('Previous sentence').props.onPress());
  expect(previous).toHaveBeenCalledTimes(1);
  expect(close).not.toHaveBeenCalled();
  await act(async () => { view.unmount(); });
});

test('original and translated lines follow the reader setting in an open panel', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const panel = (presentation: 'en-zh' | 'ja-zh' | 'zh') => createElement(AppPreferenceContext.Provider, {
    value: { wordStudyEnabled: false, locale: 'zh' } as AppPreferences,
  }, createElement(SentenceWordPanel, {
    sentence: { en: 'hello world', ja: 'こんにちは', zh: '你好', presentation }, onClose: jest.fn(),
  }));
  let view!: ReactTestRenderer;
  jest.mocked(AsyncStorage.getItem).mockResolvedValueOnce('14');
  await act(async () => { view = create(panel('en-zh')); });
  const style = (testID: string) => view.root.findByProps({ testID }).props.style;
  expect(style('sentence-primary')).toContainEqual({ fontSize: 14, lineHeight: 22 });
  expect(style('sentence-translation')).toContainEqual({ fontSize: 13, lineHeight: 21 });
  await act(async () => saveQuestReaderFontSize(18));
  expect(style('sentence-primary')).toContainEqual({ fontSize: 18, lineHeight: 29 });
  expect(style('sentence-translation')).toContainEqual({ fontSize: 17, lineHeight: 26 });
  await act(async () => { view.update(panel('ja-zh')); });
  expect(style('sentence-primary')).toContainEqual({ fontSize: 18, lineHeight: 29 });
  await act(async () => { view.update(panel('zh')); });
  expect(view.root.findAllByProps({ testID: 'sentence-translation' })).toHaveLength(0);
  expect(style('sentence-primary')).toContainEqual({ fontSize: 18, lineHeight: 29 });
  await act(async () => { view.unmount(); });
});

test('invalid sizes expose a working retry instead of showing a different size', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  jest.mocked(AsyncStorage.getItem).mockResolvedValueOnce('broken').mockResolvedValueOnce('16');
  let view!: ReactTestRenderer;
  await act(async () => {
    view = create(createElement(AppPreferenceContext.Provider, {
      value: { wordStudyEnabled: false, locale: 'en' } as AppPreferences,
    }, createElement(SentenceWordPanel, { sentence: { en: 'hello world', zh: '你好' }, onClose: jest.fn() })));
  });
  expect(view.root.findAllByProps({ testID: 'sentence-primary' })).toHaveLength(0);
  await act(async () => view.root.findByProps({ children: 'Retry' }).parent!.props.onPress());
  expect(view.root.findByProps({ testID: 'sentence-primary' }).props.style).toContainEqual({ fontSize: 16, lineHeight: 26 });
  await act(async () => { view.unmount(); });
});

test('retrying the layout keeps a newly saved size even if an old read finishes late', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  jest.mocked(readOneHandedMode).mockRejectedValueOnce(new Error('busy')).mockResolvedValueOnce(true);
  let finish!: (value: string) => void;
  jest.mocked(AsyncStorage.getItem).mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  let view!: ReactTestRenderer;
  await act(async () => {
    view = create(createElement(AppPreferenceContext.Provider, {
      value: { wordStudyEnabled: false, locale: 'en' } as AppPreferences,
    }, createElement(SentenceWordPanel, { sentence: { en: 'hello world', zh: '你好' }, onClose: jest.fn() })));
  });
  await act(async () => saveQuestReaderFontSize(17));
  await act(async () => view.root.findByProps({ children: 'Retry' }).parent!.props.onPress());
  await act(async () => finish('15'));
  expect(view.root.findByProps({ testID: 'sentence-primary' }).props.style).toContainEqual({ fontSize: 17, lineHeight: 27 });
  await act(async () => { view.unmount(); });
});

test('swiping the sentence respects boundaries, taps, vertical scrolling and cancellation', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const next = jest.fn(), previous = jest.fn();
  const panel = (first: boolean) => createElement(AppPreferenceContext.Provider, {
    value: { wordStudyEnabled: false, locale: 'zh' } as AppPreferences,
  }, createElement(SentenceWordPanel, {
    sentence: { en: 'hello world', zh: '你好' },
    navigation: first ? { next } : { previous }, onClose: jest.fn(),
  }));
  let view!: ReactTestRenderer;
  await act(async () => { view = create(panel(true)); });
  const swipe = (x: number, y = 0, interrupt?: 'cancel' | 'vertical' | 'multi') => {
    const area = view.root.findByProps({ testID: 'sentence-panel-sentence' }).props;
    const start = { pageX: 150, pageY: 200 };
    const end = { pageX: 150 + x, pageY: 200 + y };
    area.onTouchStart({ nativeEvent: { touches: [start] } });
    if (interrupt === 'vertical') area.onTouchMove({ nativeEvent: { touches: [{ pageX: 149, pageY: 240 }] } });
    area.onTouchMove({ nativeEvent: { touches: [end] } });
    if (interrupt === 'cancel') area.onTouchCancel();
    if (interrupt === 'multi') area.onTouchStart({ nativeEvent: { touches: [start, end] } });
    area.onTouchEnd({ nativeEvent: { touches: [], changedTouches: [end] } });
  };
  swipe(95);
  swipe(-85, 110);
  swipe(-85, 0, 'vertical');
  swipe(-85, 0, 'cancel');
  swipe(-85, 0, 'multi');
  swipe(-28);
  const press = () => view.root.findByProps({ children: 'hello' }).props.onPress();
  await act(async () => press());
  expect(view.root.findAllByProps({ definition: 'greeting' })).toHaveLength(0);
  const area = view.root.findByProps({ testID: 'sentence-panel-sentence' }).props;
  const tap = (duration: number) => {
    const point = { pageX: 121, pageY: 179 };
    const end = { timeStamp: 100 + duration, nativeEvent: { touches: [], changedTouches: [point] }, preventDefault: jest.fn() };
    area.onTouchStart({ timeStamp: 100, nativeEvent: { touches: [point] } });
    view.root.findByProps({ children: 'hello' }).props.onTouchEnd(end);
    area.onTouchEnd(end);
    return end.preventDefault;
  };
  expect(tap(750)).not.toHaveBeenCalled();
  expect(view.root.findAllByProps({ definition: 'greeting' })).toHaveLength(0);
  swipe(1, 90);
  await act(async () => { expect(tap(70)).toHaveBeenCalledTimes(1); });
  expect(view.root.findByProps({ definition: 'greeting' })).toBeTruthy();
  expect(next).not.toHaveBeenCalled();
  swipe(-92, 10);
  expect(next).toHaveBeenCalledTimes(1);
  await act(async () => { view.update(panel(false)); });
  swipe(-100);
  swipe(82);
  expect(next).toHaveBeenCalledTimes(1);
  expect(previous).toHaveBeenCalledTimes(1);
  await act(async () => { view.unmount(); });
});
