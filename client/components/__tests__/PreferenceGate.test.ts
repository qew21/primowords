import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { AppPreferenceProvider, PreferenceGate } from '../PreferenceGate';
import { AppBottomNav } from '../AppBottomNav';
import { fetchStudyPreferences, saveStudyPreferences, type StudyPreferences } from '../../lib/api';
import { readStudyPreferencesCache } from '../../lib/study-preferences-cache';
import { STUDY_LEVELS, STUDY_LEVEL_LABELS } from '../../../shared/preferences';
import { loadStudyLevelCounts } from '../../lib/study-level-counts';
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
  TouchableOpacity: 'TouchableOpacity', Pressable: 'Pressable', Modal: 'Modal',
}));
const mockChoices = new Map<string, string>();
jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: async (key: string) => mockChoices.get(key) ?? null,
  setItem: async (key: string, value: string) => { mockChoices.set(key, value); },
}));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
jest.mock('@expo/vector-icons/Ionicons', () => 'Ionicons');
jest.mock('../AppThemeProvider', () => ({ useAppTheme: () => ({ colors: {} }), useThemeStyles: () => ({}) }));
jest.mock('../../theme', () => ({ spacing: { xs: 4 }, typography: { weights: {} } }));
jest.mock('../../lib/public-client-config', () => ({ publicClientConfig: { localMode: false } }));
jest.mock('../../lib/study-level-counts', () => ({ loadStudyLevelCounts: jest.fn() }));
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
const selected = () => view.root.findAllByProps({ accessibilityRole: 'checkbox', 'aria-checked': true }).map(item => item.props.accessibilityLabel);
const levels = () => view.root.findAllByProps({ accessibilityRole: 'checkbox' }).map(item => item.props.accessibilityLabel);

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  jest.resetAllMocks();
  mockChoices.clear();
  mockPath = '/main';
  jest.mocked(loadStudyLevelCounts).mockResolvedValue(Object.fromEntries(
    STUDY_LEVELS.map((level, index) => [level, index + 1])
  ) as Record<typeof STUDY_LEVELS[number], number>);
  jest.mocked(readStudyPreferencesCache).mockResolvedValue(null);
  jest.mocked(fetchStudyPreferences).mockResolvedValue(noPlan);
});
afterEach(async () => { await act(async () => view.unmount()); });

test('first login uses every study level, starts with both CET levels and rejects an empty plan', async () => {
  await mount();
  expect(tabs()).toEqual([]);
  expect(loadStudyLevelCounts).not.toHaveBeenCalled();
  await press('学习范围');
  expect(levels()).toEqual(STUDY_LEVELS.map(level => STUDY_LEVEL_LABELS[level].zh));
  expect(selected()).toEqual(['四级', '六级']);
  await press('四级');
  await press('六级');
  expect(view.root.findByProps({ accessibilityLabel: '确定' }).props.disabled).toBe(true);
  await press('确定');
  expect(saveStudyPreferences).not.toHaveBeenCalled();
  await press('高中');
  await press('确定');
  expect(saveStudyPreferences).not.toHaveBeenCalled();
  jest.mocked(saveStudyPreferences).mockRejectedValueOnce(new Error('offline'));
  await press('开始使用');
  expect(view.root.findByProps({ accessibilityRole: 'alert' }).props.children).toBe('设置未保存，请重试。');
  await press('学习范围');
  expect(selected()).toEqual(['高中']);
  await press('原神词组一');
  await press('关闭学习范围选择');
  jest.mocked(readStudyPreferencesCache).mockResolvedValue({ value: configured, cachedAt: Date.now() });
  await press('开始使用');
  expect(saveStudyPreferences).toHaveBeenLastCalledWith({ wordStudyEnabled: true, studyLevels: ['senior'], locale: 'zh' });
  expect(tabs()).toEqual(['Study', 'Game', 'Lookup', 'Me']);
});

test('language and phrase-only draft survive mode switches and are saved once together', async () => {
  await mount();
  await press('English');
  await press('Study levels');
  expect(levels()).toEqual(STUDY_LEVELS.map(level => STUDY_LEVEL_LABELS[level].en));
  expect(selected()).toEqual(['CET-4', 'CET-6']);
  await press('CET-4');
  await press('CET-6');
  await press('Genshin Phrases II');
  await press('Apply');
  await press('Read + Listen');
  expect(view.root.findAllByProps({ accessibilityLabel: 'Study levels' })).toHaveLength(0);
  await press('中文');
  await press('阅读 + 精听 + 背单词');
  await press('学习范围');
  expect(selected()).toEqual(['原神词组二']);
  await press('确定');
  await press('English');
  expect(saveStudyPreferences).not.toHaveBeenCalled();
  jest.mocked(readStudyPreferencesCache).mockResolvedValue({ value: configured, cachedAt: Date.now() });
  await press('Get started');
  expect(saveStudyPreferences).toHaveBeenCalledTimes(1);
  expect(saveStudyPreferences).toHaveBeenCalledWith({ wordStudyEnabled: true, studyLevels: ['genshin_phrase_two'], locale: 'en' });
});

test('the picker retries missing counts without resetting the draft or saving', async () => {
  jest.mocked(loadStudyLevelCounts).mockRejectedValueOnce(new Error('catalog unavailable'));
  await mount();
  await press('English');
  await press('Study levels');
  expect(view.root.findByProps({ accessibilityRole: 'alert' }).props.children).toBe('Could not load study levels');
  expect(view.root.findByProps({ accessibilityLabel: 'Apply' }).props.disabled).toBe(true);
  await press('Retry');
  expect(selected()).toEqual(['CET-4', 'CET-6']);
  expect(saveStudyPreferences).not.toHaveBeenCalled();
});

test('reading only saves the selected language and default plan without loading the catalog', async () => {
  await mount();
  await press('阅读 + 精听');
  await press('English');
  expect(view.root.findAllByProps({ accessibilityLabel: 'Study levels' })).toHaveLength(0);
  jest.mocked(readStudyPreferencesCache).mockResolvedValue({ value: { ...configured, wordStudyEnabled: false }, cachedAt: Date.now() });
  await press('Get started');
  expect(loadStudyLevelCounts).not.toHaveBeenCalled();
  expect(saveStudyPreferences).toHaveBeenCalledWith({ wordStudyEnabled: false, studyLevels: ['cet', 'cet6'], locale: 'en' });
  expect(tabs()).toEqual(['Game', 'Me']);
});

test.each(['main', 'lookup', 'stats', 'study-cloze', 'study-review', 'vocabulary'])('offline account blocks direct %s without mounting study', async name => {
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
  expect(tabs()).toEqual(['Study', 'Game', 'Lookup', 'Me']);
});

test('legacy accounts use only their own saved reading choice offline', async () => {
  mockChoices.set('studySetup:v1:a', 'off');
  mockChoices.set('studySetup:v1:b', 'on');
  jest.mocked(readStudyPreferencesCache).mockResolvedValue({ value: { locale: 'en' } as StudyPreferences, cachedAt: Date.now() });
  mockPath = '/quests';
  await mount();
  expect(fetchStudyPreferences).not.toHaveBeenCalled();
  expect(tabs()).toEqual(['Game', 'Me']);
});
