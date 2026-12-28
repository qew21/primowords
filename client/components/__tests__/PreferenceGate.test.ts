import { createElement, createRef, useImperativeHandle } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { Platform } from 'react-native';
import { recordAppLog } from '../../lib/app-logger';
import { AppPreferenceProvider, PreferenceGate } from '../PreferenceGate';
import { AppBottomNav } from '../AppBottomNav';
import { ApiResponseError, fetchStudyPreferences, flushFavoriteMutations, saveStudyPreferences, type StudyPreferences } from '../../lib/api';
import { updateNativeSession } from '../../lib/native-session';
import { flushStudySyncQueue } from '../../lib/study-sync-queue';
import { flushStudyActivityQueue } from '../../lib/study-activity-queue';
import { readStudyPreferencesCache } from '../../lib/study-preferences-cache';
import { STUDY_LEVELS, STUDY_LEVEL_LABELS } from '../../../shared/preferences';
import { loadStudyLevelCounts } from '../../lib/study-level-counts';
import { useAppPreferences } from '../../lib/app-preferences';

const mockReplace = jest.fn();
let mockState: (state: string) => void;
let mockAuth: (signedIn: boolean) => void;
let mockPath = '/main';
jest.mock('expo-router', () => ({
  usePathname: () => mockPath,
  useRouter: () => ({ replace: mockReplace }),
}));
jest.mock('react-native', () => ({
  Platform: { OS: 'android' }, AppState: { addEventListener: (_: string, callback: typeof mockState) => {
    mockState = callback;
    return { remove: jest.fn() };
  } },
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
jest.mock('../../lib/app-logger', () => ({ recordAppLog: jest.fn() }));
jest.mock('../../lib/study-level-counts', () => ({ loadStudyLevelCounts: jest.fn() }));
jest.mock('../../lib/study-widget-native', () => ({ clearStudyWidgetCard: async () => {} }));
jest.mock('../../lib/study-sync-queue', () => ({ flushStudySyncQueue: jest.fn() }));
jest.mock('../../lib/study-activity-queue', () => ({ flushStudyActivityQueue: jest.fn() }));
jest.mock('../../lib/api', () => ({
  ApiResponseError: class extends Error { constructor(message: string, public status: number) { super(message); } },
  getStoredUser: async () => ({ id: 'a' }), subscribeToAuthState: (listener: typeof mockAuth) => { mockAuth = listener; return () => {}; },
  invalidateStudyPreferencesCache: jest.fn(),
  fetchStudyPreferences: jest.fn(), saveStudyPreferences: jest.fn(), flushFavoriteMutations: jest.fn(),
}));
jest.mock('../../lib/study-preferences-cache', () => ({
  getStudyPreferencesCacheRevision: () => 0, readStudyPreferencesCache: jest.fn(), subscribeStudyPreferencesCache: () => () => {},
  beginStudyPreferencesCacheUpdate: () => 0, STUDY_PREFS_CACHE_KEY_PREFIX: 'studyPreferences:v4:',
}));

const noPlan = { hasStudyPreferences: false, wordStudyEnabled: true, locale: 'zh' } as StudyPreferences;
const configured = { ...noPlan, hasStudyPreferences: true, locale: 'en' as const };
let view: ReactTestRenderer;
const preferences = createRef<ReturnType<typeof useAppPreferences>>();
function Screen() {
  const app = useAppPreferences();
  useImperativeHandle(preferences, () => app, [app]);
  return createElement(AppBottomNav, { active: 'quests' });
}
async function mount(name = '(tabs)') {
  await act(async () => {
    view = create(createElement(AppPreferenceProvider, { authenticated: true },
      createElement(PreferenceGate, { name }, createElement(Screen))));
  });
}
const tabs = () => view.root.findAllByProps({ accessibilityRole: (Platform.OS as string) === 'harmony' ? 'button' : 'tab' }).map(item => item.props.accessibilityLabel);
const press = async (label: string) => act(async () => { await view.root.findByProps({ accessibilityLabel: label }).props.onPress(); });
const selected = () => view.root.findAllByProps({ accessibilityRole: 'checkbox', 'aria-checked': true }).map(item => item.props.accessibilityLabel);
const levels = () => view.root.findAllByProps({ accessibilityRole: 'checkbox' }).map(item => item.props.accessibilityLabel);

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  jest.resetAllMocks();
  updateNativeSession('reset');
  jest.mocked(flushStudySyncQueue).mockResolvedValue({ pendingCount: 0, failedCount: 0, authRequired: false, lastSuccessfulSyncAt: null });
  jest.mocked(flushFavoriteMutations).mockResolvedValue(undefined);
  jest.mocked(flushStudyActivityQueue).mockResolvedValue(undefined);
  mockChoices.clear();
  mockPath = '/main';
  jest.mocked(loadStudyLevelCounts).mockResolvedValue(Object.fromEntries(
    STUDY_LEVELS.map((level, index) => [level, index + 1])
  ) as Record<typeof STUDY_LEVELS[number], number>);
  jest.mocked(readStudyPreferencesCache).mockResolvedValue(null);
  jest.mocked(fetchStudyPreferences).mockResolvedValue(noPlan);
});
afterEach(async () => {
  await act(async () => view.unmount());
  jest.useRealTimers();
  Object.assign(Platform, { OS: 'android' });
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'document');
});

test.each(['ios', 'android', 'harmony'])('%s keeps the entire screen unchanged on failure and recovers without a tap', async os => {
  Object.assign(Platform, { OS: os });
  jest.useFakeTimers();
  const failure = new Error('internal host / SQL error');
  jest.mocked(readStudyPreferencesCache).mockResolvedValue({ value: configured, cachedAt: Date.now() });
  jest.mocked(fetchStudyPreferences).mockRejectedValueOnce(failure).mockResolvedValue({ ...configured, wordStudyEnabled: false });
  mockPath = '/quests';
  await mount('quests');
  const before = view.toJSON();
  await act(async () => { jest.advanceTimersByTime(61_000); mockState('active'); mockState('active'); });
  expect(fetchStudyPreferences).toHaveBeenCalledTimes(1);
  expect(view.toJSON()).toEqual(before);
  expect(recordAppLog).toHaveBeenCalledWith('warn', ['[preferences] refresh', failure]);
  await act(async () => { jest.advanceTimersByTime(15_000); });
  expect(fetchStudyPreferences).toHaveBeenCalledTimes(2);
  expect(tabs()).toEqual(['Game', 'Me']);
  await act(async () => { jest.advanceTimersByTime(600_000); });
  expect(fetchStudyPreferences).toHaveBeenCalledTimes(2);
});

test('a confirmed same-account renewal refreshes preferences and pending work without remounting the screen', async () => {
  jest.mocked(readStudyPreferencesCache).mockResolvedValue({ value: configured, cachedAt: Date.now() });
  jest.mocked(fetchStudyPreferences).mockResolvedValue({ ...configured, locale: 'zh' });
  await mount();
  const original = view.root.findByType(Screen);
  const before = view.toJSON();
  await act(async () => updateNativeSession('expired'));
  expect(view.toJSON()).toEqual(before);
  expect(fetchStudyPreferences).not.toHaveBeenCalled();
  await act(async () => updateNativeSession('renewed'));
  expect(view.root.findByType(Screen)).toBe(original);
  expect(fetchStudyPreferences).toHaveBeenCalledWith({ forceRefresh: true });
  expect(preferences.current?.locale).toBe('zh');
  for (const flush of [flushStudySyncQueue, flushFavoriteMutations, flushStudyActivityQueue]) {
    expect(flush).toHaveBeenCalledTimes(1);
    expect(flush).toHaveBeenCalledWith(true);
  }
});

test('an older saved plan opens immediately, pauses retries in background and cancels them at logout', async () => {
  jest.useFakeTimers();
  jest.mocked(readStudyPreferencesCache).mockResolvedValue({ value: configured, cachedAt: Date.now() - 90_000 });
  jest.mocked(fetchStudyPreferences).mockRejectedValue(new Error('network request failed'));
  await mount();
  expect(tabs()).toEqual(['Study', 'Game', 'Lookup', 'Me']);
  expect(JSON.stringify(view.toJSON())).not.toMatch(/失败|retry|network/i);
  await act(async () => { mockState('background'); jest.advanceTimersByTime(30_000); });
  expect(fetchStudyPreferences).toHaveBeenCalledTimes(1);
  await act(async () => { mockState('active'); });
  expect(fetchStudyPreferences).toHaveBeenCalledTimes(2);
  await act(async () => { mockAuth(false); jest.advanceTimersByTime(600_000); });
  expect(fetchStudyPreferences).toHaveBeenCalledTimes(2);
  expect(tabs()).toEqual([]);
});

test('the same route can switch sessions without applying a stale response', async () => {
  let previous!: (value: StudyPreferences) => void;
  jest.mocked(fetchStudyPreferences).mockImplementationOnce(() => new Promise(resolve => { previous = resolve; }))
    .mockResolvedValue(configured);
  await mount();
  await act(async () => { mockAuth(false); mockAuth(true); });
  expect(tabs()).toEqual(['Study', 'Game', 'Lookup', 'Me']);
  await act(async () => { previous(noPlan); });
  expect(tabs()).toEqual(['Study', 'Game', 'Lookup', 'Me']);
});

test.each([true, false])('a retry due during a save runs only when the save did not complete (saved=%s)', async saved => {
  jest.useFakeTimers();
  jest.mocked(readStudyPreferencesCache).mockResolvedValue({ value: configured, cachedAt: Date.now() - 90_000 });
  jest.mocked(fetchStudyPreferences).mockRejectedValueOnce(new Error('timeout')).mockResolvedValue(configured);
  let finish!: () => void;
  jest.mocked(saveStudyPreferences).mockImplementationOnce(() => new Promise((resolve, reject) => {
    finish = () => saved ? resolve(configured) : reject(new Error('offline'));
  }));
  await mount();
  await act(async () => {
    const work = preferences.current!.updateAppPreferences({ locale: 'en' });
    jest.advanceTimersByTime(15_000);
    expect(fetchStudyPreferences).toHaveBeenCalledTimes(1);
    finish();
    if (saved) await work;
    else await expect(work).rejects.toThrow('offline');
  });
  expect(fetchStudyPreferences).toHaveBeenCalledTimes(saved ? 1 : 2);
});

test('Web retries when online and ignores a broken preference event from another tab', async () => {
  Object.assign(Platform, { OS: 'web' });
  const target = new EventTarget();
  Object.assign(globalThis, { window: target, document: { documentElement: {} } });
  jest.mocked(readStudyPreferencesCache).mockResolvedValue({ value: configured, cachedAt: Date.now() - 90_000 });
  jest.mocked(fetchStudyPreferences).mockRejectedValueOnce(new Error('server details')).mockResolvedValue(configured);
  await mount();
  const before = view.toJSON();
  expect(tabs()).toEqual(['Study', 'Game', 'Lookup', 'Me']);
  expect(JSON.stringify(before)).not.toMatch(/sync preferences|retry|server details/i);
  await act(async () => { target.dispatchEvent(new Event('online')); });
  expect(fetchStudyPreferences).toHaveBeenCalledTimes(2);
  const refreshed = view.toJSON();
  jest.mocked(readStudyPreferencesCache).mockRejectedValueOnce(new Error('broken JSON'));
  await act(async () => {
    target.dispatchEvent(Object.assign(new Event('storage'), { key: 'studyPreferences:v4:a', newValue: 'bad' }));
  });
  expect(view.toJSON()).toEqual(refreshed);
  expect(recordAppLog).toHaveBeenCalledWith('warn', ['[preferences] could not read change from another tab', expect.any(Error)]);
});

test('no usable plan keeps a working retry without exposing diagnostics or guessing setup', async () => {
  jest.mocked(readStudyPreferencesCache).mockResolvedValue({ value: { locale: 'en' } as StudyPreferences, cachedAt: Date.now() });
  jest.mocked(fetchStudyPreferences).mockRejectedValueOnce(new Error('network request failed: private details')).mockResolvedValue(configured);
  await mount();
  expect(tabs()).toEqual([]);
  expect(JSON.stringify(view.toJSON())).not.toMatch(/private details|开始使用|Get started/);
  await press('重试');
  expect(tabs()).toEqual(['Study', 'Game', 'Lookup', 'Me']);
});

test('does not loop on rejected credentials or repeatedly retry a transient error', async () => {
  jest.useFakeTimers();
  jest.mocked(readStudyPreferencesCache).mockResolvedValue({ value: configured, cachedAt: Date.now() - 90_000 });
  jest.mocked(fetchStudyPreferences).mockRejectedValueOnce(new ApiResponseError('unauthorized', 401)).mockRejectedValue(new Error('offline'));
  await mount();
  await act(async () => { jest.advanceTimersByTime(600_000); });
  expect(fetchStudyPreferences).toHaveBeenCalledTimes(1);
  await act(async () => { mockState('active'); });
  for (const ms of [15_000, 60_000, 300_000, 600_000]) await act(async () => { jest.advanceTimersByTime(ms); });
  expect(fetchStudyPreferences).toHaveBeenCalledTimes(5);
  expect(tabs()).toEqual(['Study', 'Game', 'Lookup', 'Me']);
});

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
