import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { AppPreferenceContext, type AppPreferences } from '../../lib/app-preferences';
import { updateQuestWordStudy, updateSavedSentence } from '../../lib/api';
import { lookupWordKnowledge } from '../../lib/word-knowledge';
import { SentenceWordPanel } from '../SentenceWordPanel';

jest.mock('../../extensions/speech', () => ({
  useFollowPanel: (_line: string, _target: unknown, close: () => void) => ({ back: close, open: jest.fn() }),
}));
jest.mock('react-native', () => ({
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
jest.mock('../SavedVoiceAudioButton', () => ({ SavedVoiceAudioButton: 'SavedVoiceAudioButton' }));
jest.mock('../SentencePosterPreview', () => ({}));
jest.mock('../../lib/shared-sentence', () => ({}));
jest.mock('../../lib/export-sentence-poster', () => ({}));
jest.mock('../../lib/api', () => ({ updateQuestWordStudy: jest.fn(), updateSavedSentence: jest.fn() }));
jest.mock('../../lib/favorite-state', () => ({ favoriteValue: () => false }));
jest.mock('../../lib/one-handed-mode', () => ({ readOneHandedMode: async () => false }));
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
  expect(button('Previous sentence').findByProps({ children: 'Previous' })).toBeTruthy();
  expect(button('Next sentence').findByProps({ children: 'Next' })).toBeTruthy();
  const sentence = view.root.findByProps({ testID: 'sentence-panel-sentence' });
  expect(sentence.findAllByProps({ locale: 'en' })).toHaveLength(0);
  expect(view.root.findByProps({ testID: 'sentence-panel-footer' }).findByProps({ locale: 'en' }).props.dialogue.id).toBe(1);
  expect(button('Previous sentence').props.disabled).toBe(true);
  expect(button('Next sentence').props.disabled).toBe(false);
  await act(async () => button('Next sentence').props.onPress());
  expect(next).toHaveBeenCalledTimes(1);
  await act(async () => { view.update(panel(2)); });
  expect(button('Next sentence').props.disabled).toBe(true);
  expect(button('Previous sentence').props.disabled).toBe(false);
  expect(view.root.findAllByProps({ definition: 'greeting' })).toHaveLength(0);
  expect(view.root.findByProps({ locale: 'en' }).props.dialogue.id).toBe(2);
  await act(async () => button('Previous sentence').props.onPress());
  expect(previous).toHaveBeenCalledTimes(1);
  expect(close).not.toHaveBeenCalled();
  await act(async () => { view.unmount(); });
});
