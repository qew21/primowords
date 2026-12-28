import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { VocabularyView } from '../VocabularyView';
import { fetchPhraseFavorites } from '../../lib/api';
import { recordAppLog } from '../../lib/app-logger';

const mockPreferences = { locale: 'zh', capabilities: { favorites: true }, studyLevels: ['cet'] };
const mockCatalog = jest.fn();
const mockPosition = { readPosition: async () => null, restorePosition: jest.fn() };
jest.mock('react-native', () => ({
  Platform: { OS: 'ios' }, StyleSheet: { create: (styles: unknown) => styles },
  View: 'View', Text: 'Text', TextInput: 'TextInput', ScrollView: 'ScrollView',
  TouchableOpacity: 'TouchableOpacity', ActivityIndicator: 'ActivityIndicator', RefreshControl: 'RefreshControl',
  FlatList: ({ data, ListEmptyComponent, refreshControl }: {
    data: { word: string }[]; ListEmptyComponent: React.ReactNode; refreshControl: React.ReactNode;
  }) => {
    const { createElement } = jest.requireActual<typeof import('react')>('react');
    return createElement('List', {}, refreshControl, data.length ? data.map(item => item.word) : ListEmptyComponent);
  },
}));
jest.mock('expo-router', () => ({ useFocusEffect: jest.fn(), useRouter: () => ({}) }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 59, bottom: 34 }) }));
jest.mock('@expo/vector-icons/Feather', () => 'Feather');
jest.mock('../../theme', () => ({ spacing: { sm: 8 } }));
jest.mock('../AppThemeProvider', () => ({ useThemeStyles: () => ({}), useAppTheme: () => ({ colors: {} }) }));
jest.mock('../WebContentDataGate', () => ({ WebContentDataGate: 'WebContentDataGate' }));
jest.mock('../KeyboardViewport', () => ({ useSearchKeyboard: () => ({ open: false }) }));
jest.mock('../AppBottomNav', () => ({}));
jest.mock('../MasteryDialog', () => ({}));
jest.mock('../DialoguePlaybackButton', () => ({}));
jest.mock('../WordKnowledge', () => ({}));
jest.mock('../FavoriteIcon', () => ({}));
jest.mock('../../hooks/useVocabularyAudio', () => ({ useVocabularyAudio: () => ({ problem: null }) }));
jest.mock('../../hooks/useFavorites', () => ({ useFavorites: () => ({}) }));
jest.mock('../../hooks/useLocalListPosition', () => ({
  useLocalListPosition: (_id: string, _enabled: boolean, items: unknown[]) => ({ ...mockPosition, items }),
}));
jest.mock('../../lib/api', () => ({ fetchPhraseFavorites: jest.fn() }));
jest.mock('../../lib/app-logger', () => ({ recordAppLog: jest.fn() }));
jest.mock('../../lib/app-preferences', () => ({ useAppPreferences: () => ({ preferences: mockPreferences, locale: 'zh' }) }));
jest.mock('../../lib/favorite-sync', () => ({ favoriteState: { getSnapshot: () => ({ mutationRevision: 0 }) } }));
jest.mock('../../lib/favorite-state', () => ({ favoriteValue: () => false }));
jest.mock('../../lib/vocabulary-catalog', () => ({
  readBundledWordCatalog: () => mockCatalog(), getVocabularyInitials: () => ['A'],
  searchBundledVocabulary: (rows: unknown[]) => rows,
}));
jest.mock('../../lib/word-knowledge', () => ({}));
jest.mock('../../lib/recording-availability', () => ({}));
jest.mock('../../lib/study-examples', () => ({}));
jest.mock('../../lib/study-definitions', () => ({}));
jest.mock('../../lib/study-mnemonics', () => ({}));
jest.mock('../../lib/study-cache', () => ({}));
jest.mock('../../lib/progress', () => ({}));
jest.mock('../../lib/vocabulary-example-index', () => ({}));
jest.mock('../../../shared/word-levels', () => ({}));
jest.mock('../../../shared/standard-vocabulary', () => ({}));

test('a favorite read or refresh failure preserves the active list, but different filters must not show old rows', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  jest.useFakeTimers();
  const cause = new Error('SQLITE_SECRET /api/private');
  jest.mocked(fetchPhraseFavorites).mockRejectedValue(cause);
  mockCatalog.mockReturnValue([{ word: 'amber', level: 'cet' }]);
  let view!: ReactTestRenderer;
  const text = () => JSON.stringify(view.toJSON());
  try {
    await act(async () => { view = create(createElement(VocabularyView, { goBack: jest.fn() })); });
    expect(recordAppLog).toHaveBeenCalledWith('warn', ['[vocabulary] read favorites', cause]);
    expect(text()).toContain('amber');
    expect(text()).not.toMatch(/SQLITE_SECRET|收藏状态读取失败|暂时无法读取收藏|点击重试/);
    mockCatalog.mockImplementation(() => { throw cause; });
    await act(async () => view.root.findByProps({ refreshing: false }).props.onRefresh());
    expect(text()).toContain('amber');
    expect(text()).toContain('未能刷新');
    await act(async () => { jest.advanceTimersByTime(5000); });
    expect(text()).not.toContain('未能刷新');
    await act(async () => view.root.findByProps({ accessibilityLabel: '定位到A开头的单词' }).props.onPress());
    expect(text()).not.toMatch(/SQLITE_SECRET|amber/);
    expect(text()).toContain('重新加载');
    mockCatalog.mockReturnValue([{ word: 'apple', level: 'cet' }]);
    await act(async () => view.root.findByProps({ children: '重新加载' }).parent!.props.onPress());
    expect(text()).toContain('apple');
    expect(text()).not.toContain('重新加载');
  } finally {
    if (view) await act(async () => view.unmount());
    jest.useRealTimers();
  }
});
