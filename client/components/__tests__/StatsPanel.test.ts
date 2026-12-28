import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { Alert, ScrollView, Text, TouchableOpacity } from 'react-native';
import { StatsPanel } from '../StatsPanel';
import { fetchStats } from '../../lib/api';
import { recordAppLog } from '../../lib/app-logger';
import { confirmAction } from '../../lib/confirm-action';
import { flushStudyActivityQueue } from '../../lib/study-activity-queue';
import { flushStudySyncQueue, retryFailedStudyReviews, discardFailedStudyReviews, type StudySyncStatus } from '../../lib/study-sync-queue';
import type { StatsData } from '../../lib/stats-presentation';

let mockLocale = 'zh';
const mockPush = jest.fn();
jest.mock('react-native', () => ({
  Platform: { OS: 'ios' }, Alert: { alert: jest.fn() }, StyleSheet: { create: (styles: unknown) => styles },
  Text: 'Text', View: 'View', ScrollView: 'ScrollView', TouchableOpacity: 'TouchableOpacity',
  ActivityIndicator: 'ActivityIndicator', RefreshControl: 'RefreshControl',
}));
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush }),
  useFocusEffect: (effect: () => void) => jest.requireActual('react').useEffect(effect, [effect]),
}));
jest.mock('@expo/vector-icons/Feather', () => 'Feather');
jest.mock('../AppThemeProvider', () => ({
  useThemeStyles: () => ({}), useAppTheme: () => ({ colors: { primary: '#0f766e', surface: '#ffffff' } }),
}));
jest.mock('../../theme', () => ({}));
jest.mock('../../lib/app-preferences', () => ({ useAppPreferences: () => ({ locale: mockLocale }) }));
jest.mock('../../lib/app-logger', () => ({ recordAppLog: jest.fn() }));
jest.mock('../../lib/confirm-action', () => ({ confirmAction: jest.fn() }));
jest.mock('../../lib/api', () => ({ fetchStats: jest.fn() }));
jest.mock('../../lib/study-sync-queue', () => ({
  getStudySyncStatus: async () => clean,
  subscribeStudySyncStatus: () => () => {},
  flushStudySyncQueue: jest.fn(), retryFailedStudyReviews: jest.fn(), discardFailedStudyReviews: jest.fn(),
}));
jest.mock('../../lib/study-activity-queue', () => ({
  flushStudyActivityQueue: jest.fn(), getLastStudyActivitySyncAt: async () => null, hasUnownedStudyActivity: async () => false,
}));

const clean: StudySyncStatus = { pendingCount: 0, failedCount: 0, authRequired: false, lastSuccessfulSyncAt: null };
const data: StatsData = {
  summary: { totalCards: 0, totalNewCards: 0, totalReviewCards: 0, totalDuration: 0, studyDays: 0, streak: 0 },
  dailyStats: [], achievements: [],
  insights: {
    trackedReviews: 0, recentDifficultWords: [],
    today: { date: '2026-10-24', cardsStudied: 0, newCards: 0, reviewCards: 0, durationSecs: 0, sessions: 0, dailyNewGoal: 20, goalProgressPercent: 0 },
    accuracy: { overall: null, newCards: null, reviewCards: null }, difficulty: { again: 0, hard: 0, good: 0, easy: 0 },
  },
};
const diagnostic = new Error('SQLite /private/path/status HTTP 503');
let view: ReactTestRenderer;
const mount = async () => act(async () => { view = create(createElement(StatsPanel)); });
const content = () => view.root.findAllByType(Text).flatMap(node => node.children).join(' ');
const press = async (title: string) => act(async () => {
  const button = view.root.findAllByType(TouchableOpacity).find(node =>
    node.props.accessibilityLabel === title || node.findAllByProps({ children: title }).length > 0);
  expect(button).toBeDefined();
  expect(button!.props.disabled).not.toBe(true);
  await button!.props.onPress();
});

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  mockLocale = 'zh';
  jest.resetAllMocks();
  jest.mocked(fetchStats).mockResolvedValue(data);
  jest.mocked(flushStudySyncQueue).mockResolvedValue(clean);
  jest.mocked(flushStudyActivityQueue).mockResolvedValue(undefined);
});
afterEach(async () => { await act(async () => { view?.unmount(); }); });

test('available data remains usable during background uploads without a pull indicator, alert or diagnostic text', async () => {
  let reject!: (reason: Error) => void;
  jest.mocked(flushStudyActivityQueue).mockReturnValueOnce(new Promise<void>((_, fail) => { reject = fail; }));
  await mount();
  expect(content()).toContain('今日学习');
  expect(view.root.findByType(ScrollView).props.refreshControl.props.refreshing).toBe(false);
  await act(async () => { reject(diagnostic); });
  expect(content()).toContain('待同步');
  expect(content()).not.toMatch(/同步失败|重试同步|SQLite|503|丢弃记录/);
  expect(recordAppLog).toHaveBeenCalledWith('warn', expect.arrayContaining([diagnostic]));
  expect(Alert.alert).not.toHaveBeenCalled();
  await press('刷新学习数据');
  expect(content()).not.toContain('待同步');
  expect(retryFailedStudyReviews).not.toHaveBeenCalled();
});

test('only explicit retries replay retained records, with local feedback and confirmation before discard', async () => {
  jest.mocked(flushStudySyncQueue).mockResolvedValueOnce({ ...clean, failedCount: 2 });
  jest.mocked(retryFailedStudyReviews).mockRejectedValueOnce(diagnostic).mockResolvedValue(clean);
  await mount();
  expect(retryFailedStudyReviews).not.toHaveBeenCalled();
  await press('重试同步');
  expect(recordAppLog).toHaveBeenCalledWith('warn', expect.arrayContaining([diagnostic]));
  expect(content()).toContain('请稍后重试');
  expect(content()).not.toMatch(/SQLite|503|同步失败/);
  expect(Alert.alert).not.toHaveBeenCalled();
  await press('丢弃记录');
  expect(confirmAction).toHaveBeenCalledWith(false, expect.stringContaining('2'), expect.stringContaining('无法恢复'), '丢弃', expect.any(Function));
  expect(discardFailedStudyReviews).not.toHaveBeenCalled();
  await press('重试同步');
  expect(content()).not.toMatch(/重试同步|请稍后重试/);
  expect(retryFailedStudyReviews).toHaveBeenCalledTimes(2);
});

test('failed refresh marks the existing snapshot as previous data and never displays an internal error', async () => {
  mockLocale = 'en';
  await mount();
  jest.mocked(fetchStats).mockRejectedValueOnce(diagnostic);
  await press('Refresh statistics');
  expect(content()).toContain('Last available data');
  expect(content()).toContain('Study trends');
  expect(content()).not.toMatch(/SQLite|503|Up to date/);
  await press('Refresh statistics');
  expect(content()).not.toContain('Last available data');
});

test('requires the original account before allowing any operation on retained records', async () => {
  jest.mocked(flushStudySyncQueue).mockResolvedValueOnce({ ...clean, pendingCount: 2, failedCount: 1, authRequired: true });
  await mount();
  expect(content()).not.toMatch(/重试同步|丢弃记录/);
  await press('登录原账号同步');
  expect(mockPush).toHaveBeenCalledWith('/login');
});
