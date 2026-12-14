import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { AppPreferenceContext, type AppPreferences } from '../../lib/app-preferences';
import { updateQuestWordStudy, updateSavedSentence } from '../../lib/api';
import { lookupWordKnowledge } from '../../lib/word-knowledge';
import { SentenceWordPanel } from '../SentenceWordPanel';

// Isolate the panel from Expo Router and exercise the native follow-reading action.
jest.mock('../../agent/story-agent-host', () => ({
  useAgentFollowPanel: (_line: string, _target: unknown, close: () => void) => ({ back: close, open: jest.fn() }),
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
jest.mock('../SavedVoiceAudioButton', () => ({}));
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
  await act(async () => buttons('Save sentence')[0].props.onPress());
  expect(updateSavedSentence).toHaveBeenCalledWith('add', source);
  expect(updateQuestWordStudy).not.toHaveBeenCalled();
  await act(async () => { view.update(panel(true)); });
  expect(buttons('Save hello')).toHaveLength(1);
  await act(async () => view.root.findByProps({ children: 'world' }).props.onPress());
  expect(buttons('Save 2 selected words')).toHaveLength(1);
  expect(view.root.findByProps({ children: 'Speaking score' })).toBeDefined();
  await act(async () => { view.update(panel(false)); });
  expect(buttons('Save world')).toHaveLength(0);
  expect(buttons('Save 2 selected words')).toHaveLength(0);
  await act(async () => { view.unmount(); });
});
