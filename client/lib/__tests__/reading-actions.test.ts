import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { SentenceWordPanel, type SentenceContext } from '../../components/SentenceWordPanel';
import { ReadingSentencePanel } from '../../components/ReadingSentencePanel';
import { storyPreview, storySource } from '../reading-story-preview';
import { createReadingCard } from '../reading-card';
import { getParagraphMarks, saveReadingWords, setReadingSaved } from '../reading-library';

jest.mock('react-native', () => ({
  Platform: { OS: 'web' }, View: 'View', Text: 'Text', TextInput: 'TextInput', Modal: 'Modal',
  Pressable: 'Pressable', TouchableOpacity: 'TouchableOpacity', ScrollView: 'ScrollView', ActivityIndicator: 'ActivityIndicator',
  StyleSheet: { create: (styles: unknown) => styles },
}));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
jest.mock('expo-clipboard', () => ({}));
jest.mock('@expo/vector-icons/Ionicons', () => 'Icon');
jest.mock('../../components/AppThemeProvider', () => ({ useAppTheme: () => ({ colors: {} }), useThemeStyles: () => ({}) }));
jest.mock('../../components/WebContentDataGate', () => ({ WebContentDataGate: ({ children }: any) => children }));
jest.mock('../../components/WordKnowledge', () => ({ WordKnowledge: () => null }));
jest.mock('../../components/FavoriteIcon', () => ({ FavoriteIcon: () => null }));
jest.mock('../../components/SavedVoiceAudioButton', () => ({}));
jest.mock('../../components/SentencePosterPreview', () => ({}));
jest.mock('../../components/DialoguePlaybackButton', () => ({}));
jest.mock('../../hooks/useWordPronunciation', () => ({ useWordPronunciation: () => ({ stop: jest.fn() }) }));
jest.mock('../../hooks/useFavorites', () => ({ useFavorites: () => ({}) }));
jest.mock('../../hooks/useSavedSentences', () => ({ useSavedSentences: () => ({ sentences: {} }) }));
jest.mock('../../theme', () => ({ spacing: { md: 12 } }));
jest.mock('../../../shared/ghosun-knowledge', () => ({ canonicalKnowledgeWord: (word: string) => word }));
jest.mock('../../../shared/standard-vocabulary', () => ({ isStandardVocabularyWord: () => true }));
jest.mock('../favorite-state', () => ({ favoriteValue: () => false }));
jest.mock('../api', () => ({}));
jest.mock('../reading-card', () => ({ createReadingCard: jest.fn() }));
jest.mock('../reading-library', () => ({
  getParagraphMarks: jest.fn(), setReadingSaved: jest.fn(), saveReadingWords: jest.fn(),
  makeReadingExample: (_book: unknown, _anchor: unknown, p: object, word = '') => ({ ...p, word }),
}));
jest.mock('../word-knowledge', () => ({ lookupWordKnowledge: () => null }));
jest.mock('../one-handed-mode', () => ({ readOneHandedMode: async () => false }));
jest.mock('../quest-content-store', () => ({ lookupLocalGenshinTerm: async () => null }));
jest.mock('../export-sentence-poster', () => ({ canExportSentencePoster: true }));
jest.mock('../shared-sentence', () => ({}));
jest.mock('../sentence-tools', () => ({
  MAX_SELECTED_WORDS: 20, selectedSentencePhrase: () => null,
  lookupSentenceWord: (word: string) => ({ definition: word === 'blue' ? '蓝色的' : '小鸟' }),
  sentenceParts: () => [{ text: 'blue', word: 'blue' }, { text: ' ' }, { text: 'bird', word: 'bird' }],
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let screen: ReactTestRenderer;
const close = jest.fn();
async function render(local = true, longPress = false) {
  const sentence: SentenceContext = { en: 'blue bird', zh: '蓝鸟', initialWordOffset: longPress ? undefined : 0 };
  const element = local ? createElement(ReadingSentencePanel, {
    account: 'reader', lookup: jest.fn(), paragraph: { en: sentence.en, zh: sentence.zh },
    initialWordOffset: sentence.initialWordOffset, onClose: close,
    anchor: { materialId: 'item', chapterId: 'one', paragraphIndex: 0, revision: 'v1' },
    book: { title: 'Book', author: 'Writer', id: 'item', revision: 'v1', kind: 'article', chapters: [{ id: 'one', title: 'A', count: 1 }] },
  }) : createElement(SentenceWordPanel, { sentence, onClose: close });
  await act(async () => { screen = create(element); });
}
function button(label: string) {
  return screen.root.find(node => node.type === 'Text' && node.props.children === label).parent!;
}
function field() { return screen.root.findByProps({ accessibilityLabel: '词卡背面' }); }
function attemptDismiss() {
  screen.root.find(node => node.type === 'Text' && node.props.children === 'bird').props.onPress();
  screen.root.find(node => node.type === 'Modal').props.onRequestClose();
  for (const item of screen.root.findAllByProps({ accessibilityLabel: '关闭选词面板' })) item.props.onPress();
}
beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(getParagraphMarks).mockResolvedValue(new Map());
});
afterEach(() => act(() => screen.unmount()));

test('editing blocks switching and every panel dismissal until explicit cancellation', async () => {
  await render();
  act(() => button('制卡').props.onPress());
  expect(field().props.value).toBe('蓝色的');
  const share = screen.root.findByProps({ accessibilityLabel: '分享句子图片' });
  expect(share.props.disabled).toBe(true);
  act(() => share.props.onPress());
  act(() => { field().props.onChangeText('自定义'); attemptDismiss(); });
  expect(close).not.toHaveBeenCalled();
  expect(field().props.value).toBe('自定义');
  act(() => button('取消制卡').props.onPress());
  act(() => screen.root.find(node => node.type === 'Text' && node.props.children === 'bird').props.onPress());
  act(() => button('制卡').props.onPress());
  expect(field().props.value).toBe('小鸟');
  act(() => button('取消制卡').props.onPress());
  act(() => screen.root.find(node => node.type === 'Modal').props.onRequestClose());
  expect(close).toHaveBeenCalledTimes(1);
});

test('card writes lock synchronously, retain the original draft on failure and unblock after retry', async () => {
  let fail!: (reason: Error) => void;
  jest.mocked(createReadingCard).mockReturnValueOnce(new Promise((_, reject) => { fail = reject; })).mockResolvedValue('added');
  await render();
  act(() => button('制卡').props.onPress());
  act(() => field().props.onChangeText('自定义'));
  const save = button('保存卡片').props.onPress;
  act(() => { save(); save(); button('取消制卡').props.onPress(); attemptDismiss(); });
  expect(field().props.editable).toBe(false);
  expect(createReadingCard).toHaveBeenCalledTimes(1);
  expect(close).not.toHaveBeenCalled();
  await act(async () => { fail(new Error('存储空间不足')); });
  expect(field().props.value).toBe('自定义');
  expect(field().props.editable).toBe(true);
  expect(screen.root.findByProps({ accessibilityRole: 'alert' }).props.children).toBe('存储空间不足');
  act(attemptDismiss);
  expect(close).not.toHaveBeenCalled();
  await act(async () => button('保存卡片').props.onPress());
  expect(createReadingCard).toHaveBeenLastCalledWith('reader', expect.objectContaining({ word: 'blue', definition: '自定义' }));
  expect(getParagraphMarks).toHaveBeenCalledTimes(1);
  expect(screen.root.findAllByProps({ accessibilityLabel: '词卡背面' })).toHaveLength(0);
  act(() => screen.root.find(node => node.type === 'Modal').props.onRequestClose());
  expect(close).toHaveBeenCalledTimes(1);
});

test('a duplicate does not claim success or discard edits', async () => {
  jest.mocked(createReadingCard).mockResolvedValue('existing');
  await render();
  act(() => button('制卡').props.onPress());
  act(() => field().props.onChangeText('修订释义'));
  await act(async () => button('保存卡片').props.onPress());
  expect(screen.root.findByProps({ accessibilityRole: 'alert' }).props.children).toContain('未保存');
  expect(field().props.value).toBe('修订释义');
});

test('long press uses both texts, full shared controls and local sentence, word and multi-word marks', async () => {
  await render(true, true);
  const control = (accessibilityLabel: string) => screen.root.findByProps({ accessibilityLabel });
  const tap = (text: string) => act(() => screen.root.find(node => node.type === 'Text' && node.props.children === text).props.onPress());
  expect(control('复制双语句子')).toBeTruthy();
  expect(control('分享句子图片')).toBeTruthy();
  expect(screen.root.findAllByProps({ accessibilityLabel: '复制原句链接' })).toHaveLength(0);
  expect(screen.root.findByProps({ testID: 'sentence-panel-definition' })).toBeTruthy();
  expect(screen.root.find(node => node.type === 'Text' && node.props.children === '蓝鸟')).toBeTruthy();
  jest.mocked(getParagraphMarks).mockResolvedValueOnce(new Map([['', false]]));
  await act(async () => control('收藏本段').props.onPress());
  expect(setReadingSaved).toHaveBeenCalledWith('reader', { en: 'blue bird', zh: '蓝鸟', word: '' }, true);
  expect(control('取消收藏本段').props.accessibilityState.selected).toBe(true);
  tap('blue');
  tap('bird');
  await act(async () => control('收藏所选 2 个未收藏的单词').props.onPress());
  expect(saveReadingWords).toHaveBeenCalledWith('reader', expect.anything(), ['blue','bird']);
  await act(async () => control('收藏 bird').props.onPress());
  expect(setReadingSaved).toHaveBeenLastCalledWith('reader', expect.objectContaining({word:'bird'}), true);
  act(() => control('完成选词，关闭面板').props.onPress());
  expect(close).toHaveBeenCalledTimes(1);
});

test('the link targets the exact verified public page and cannot be supplied by an import', async () => {
  await render();
  const { material } = storyPreview.indexed;
  const chapter = material.chapters[0];
  const anchor = { materialId: material.id, revision: material.revision, chapterId: chapter.id, paragraphIndex: 3 };
  const paragraph = chapter.paragraphs[3];
  expect(storySource(anchor, paragraph)?.url).toEqual(material.url + '#text05');
  expect(storySource({ ...anchor, materialId: 'private-copy' }, paragraph)).toBeUndefined();
  expect(storySource(anchor, { ...paragraph, en: 'private' })).toBeUndefined();
});

test('ordinary story panels keep their selection and dismissal flow', async () => {
  await render(false);
  act(() => screen.root.find(node => node.type === 'Text' && node.props.children === 'bird').props.onPress());
  expect(screen.root.findByProps({ accessibilityLabel: '复制单词 bird' })).toBeTruthy();
  act(() => screen.root.findByProps({ accessibilityLabel: '完成选词，关闭面板' }).props.onPress());
  expect(close).toHaveBeenCalledTimes(1);
  expect(getParagraphMarks).not.toHaveBeenCalled();
});
