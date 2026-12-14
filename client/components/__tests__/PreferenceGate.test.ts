import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { AppPreferenceProvider, PreferenceGate } from '../PreferenceGate';
import { AppBottomNav } from '../AppBottomNav';
import { fetchStudyPreferences, saveStudyPreferences, type StudyPreferences } from '../../lib/api';
import { readStudyPreferencesCache } from '../../lib/study-preferences-cache';
import { useAppPreferences } from '../../lib/app-preferences';

const mockReplace = jest.fn();
let mockPath = '/main';
jest.mock('expo-router', () => ({
  usePathname: () => mockPath,
  useRouter: () => ({ replace: mockReplace }),
}));
jest.mock('react-native', () => ({
  Platform: { OS: 'android' }, AppState: { addEventListener: () => ({ remove: jest.fn() }) },
  StyleSheet: { create: (styles: unknown) => styles }, useWindowDimensions: () => ({ width: 390, fontScale: 1 }),
  View: 'View', Text: 'Text', ActivityIndicator: 'ActivityIndicator', ScrollView: 'ScrollView',
  TouchableOpacity: 'TouchableOpacity', Pressable: 'Pressable',
}));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
jest.mock('@expo/vector-icons/Ionicons', () => 'Ionicons');
jest.mock('../AppThemeProvider', () => ({ useAppTheme: () => ({ colors: {} }), useThemeStyles: () => ({}) }));
jest.mock('../../theme', () => ({ spacing: { xs: 4 }, typography: { weights: {} } }));
jest.mock('../../lib/public-client-config', () => ({ publicClientConfig: { localMode: false } }));
jest.mock('../../lib/study-widget-native', () => ({ clearStudyWidgetCard: async () => {} }));
jest.mock('../../lib/study-sync-queue', () => ({ flushStudySyncQueue: async () => {} }));
jest.mock('../../lib/api', () => ({
  getStoredUser: async () => ({ id: 'a' }), subscribeToAuthState: () => () => {},
  fetchStudyPreferences: jest.fn(), saveStudyPreferences: jest.fn(),
}));
jest.mock('../../lib/study-preferences-cache', () => ({
  getStudyPreferencesCacheRevision: () => 0, readStudyPreferencesCache: jest.fn(), subscribeStudyPreferencesCache: () => () => {},
}));

const noPlan = { hasStudyPreferences: false, wordStudyEnabled: true, locale: 'zh' } as StudyPreferences;
const configured = { ...noPlan, hasStudyPreferences: true, locale: 'en' as const };
let view: ReactTestRenderer;
function Screen() {
  useAppPreferences();
  return createElement(AppBottomNav, { active: 'quests' });
}
async function mount(name = '(tabs)') {
  await act(async () => {
    view = create(createElement(AppPreferenceProvider, { authenticated: true },
      createElement(PreferenceGate, { name }, createElement(Screen))));
  });
}
const tabs = () => view.root.findAllByProps({ accessibilityRole: 'tab' }).map(item => item.props.accessibilityLabel);
const press = async (label: string) => act(async () => { await view.root.findByProps({ accessibilityLabel: label }).props.onPress(); });
const save = async () => act(async () => { view.root.findByProps({ accessibilityRole: 'button' }).props.onPress(); });

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  jest.resetAllMocks();
  mockPath = '/main';
  jest.mocked(readStudyPreferencesCache).mockResolvedValue(null);
  jest.mocked(fetchStudyPreferences).mockResolvedValue(noPlan);
});
afterEach(async () => { await act(async () => view.unmount()); });

test('first login starts with CET-4 and CET-6, prevents empty plans and retries the same draft', async () => {
  await mount();
  expect(tabs()).toEqual([]);
  const selected = () => view.root.findAllByProps({ accessibilityRole: 'checkbox', 'aria-checked': true }).map(item => item.props.accessibilityLabel);
  expect(selected()).toEqual(['四级', '六级']);
  await press('四级');
  await press('六级');
  await save();
  expect(saveStudyPreferences).not.toHaveBeenCalled();
  await press('高中');
  jest.mocked(saveStudyPreferences).mockRejectedValueOnce(new Error('offline'));
  await save();
  expect(selected()).toEqual(['高中']);
  expect(view.root.findByProps({ accessibilityRole: 'alert' }).props.children).toBe('offline');
  jest.mocked(readStudyPreferencesCache).mockResolvedValue({ value: configured, cachedAt: Date.now() });
  await save();
  expect(saveStudyPreferences).toHaveBeenLastCalledWith({ wordStudyEnabled: true, studyLevels: ['senior'], locale: 'zh' });
  expect(tabs()).toEqual(['Study', 'Game', 'Stats', 'Me']);
});

test('reading only hides study navigation and saves the default levels for later', async () => {
  await mount();
  await press('专注阅读');
  expect(view.root.findAllByProps({ accessibilityRole: 'checkbox' })).toHaveLength(0);
  jest.mocked(readStudyPreferencesCache).mockResolvedValue({ value: { ...configured, wordStudyEnabled: false }, cachedAt: Date.now() });
  await save();
  expect(saveStudyPreferences).toHaveBeenCalledWith({ wordStudyEnabled: false, studyLevels: ['cet', 'cet6'], locale: 'zh' });
  expect(tabs()).toEqual(['Game', 'Me']);
});

test.each(['main', 'stats', 'study-cloze', 'study-review', 'vocabulary'])('offline account blocks direct %s without mounting study', async name => {
  mockPath = '/' + name;
  jest.mocked(readStudyPreferencesCache).mockResolvedValue({ value: { ...configured, wordStudyEnabled: false }, cachedAt: Date.now() });
  await mount(name);
  expect(fetchStudyPreferences).not.toHaveBeenCalled();
  expect(mockReplace).toHaveBeenCalledWith('/quests');
  expect(tabs()).toEqual([]);
});

test('old cache without completion information fetches the actual preference instead of guessing', async () => {
  jest.mocked(readStudyPreferencesCache).mockResolvedValue({ value: { locale: 'zh' } as StudyPreferences, cachedAt: Date.now() });
  jest.mocked(fetchStudyPreferences).mockResolvedValue(configured);
  await mount();
  expect(fetchStudyPreferences).toHaveBeenCalledTimes(1);
  expect(tabs()).toEqual(['Study', 'Game', 'Stats', 'Me']);
});
