import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { AppPreferenceContext, type AppPreferences } from '../../lib/app-preferences';
import { updateQuestWordStudy, updateSavedSentence } from '../../lib/api';
import { lookupWordKnowledge } from '../../lib/word-knowledge';
import { readOneHandedMode } from '../../lib/one-handed-mode';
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
  expect(button('Next sentence').props.disabled).toBe(true);
  expect(button('Previous sentence').props.disabled).toBe(false);
  expect(view.root.findAllByProps({ definition: 'greeting' })).toHaveLength(0);
  expect(view.root.findByProps({ locale: 'en' }).props.dialogue.id).toBe(2);
  await act(async () => button('Previous sentence').props.onPress());
  expect(previous).toHaveBeenCalledTimes(1);
  expect(close).not.toHaveBeenCalled();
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
  swipe(1, 3);
  await act(async () => press());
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
