import { createElement, type ReactElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { Alert, FlatList, Text, TouchableOpacity } from 'react-native';
import NotificationsScreen from '../../app/notifications';
import { fetchNotifications, fetchNotificationSummary, getStoredUser, markAllNotificationsRead, markNotificationRead } from '../../lib/api';
import { readNotificationListCache, writeNotificationListCache, writeNotificationSummaryCache } from '../../lib/notification-cache';
import { recordAppLog } from '../../lib/app-logger';
import type { AppNotification, NotificationListResponse } from '../../types/notifications';

let mockLocale = 'zh';
const mockPush = jest.fn();
jest.mock('react-native', () => ({
  Alert: { alert: jest.fn() }, StyleSheet: { create: (styles: unknown) => styles },
  Text: 'Text', View: 'View', TouchableOpacity: 'TouchableOpacity', ActivityIndicator: 'ActivityIndicator',
  FlatList: (props: {
    data: AppNotification[], renderItem: (entry: { item: AppNotification }) => ReactElement,
    ListEmptyComponent: ReactElement, ListFooterComponent: ReactElement,
  }) => {
    const react = jest.requireActual<typeof import('react')>('react');
    const rows = props.data.map(item => react.cloneElement(props.renderItem({ item }), { key: item.id }));
    return react.createElement('View', null, rows.length ? rows : props.ListEmptyComponent, props.ListFooterComponent);
  },
}));
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush }) }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 59, bottom: 34 }) }));
jest.mock('../../hooks/useSafeBack', () => ({ useSafeBack: () => jest.fn() }));
jest.mock('../AppThemeProvider', () => ({ useThemeStyles: () => ({}), useAppTheme: () => ({ colors: {} }) }));
jest.mock('../../theme', () => ({}));
jest.mock('../../lib/app-preferences', () => ({ useAppPreferences: () => ({ locale: mockLocale }) }));
jest.mock('../../lib/app-logger', () => ({ recordAppLog: jest.fn() }));
jest.mock('../../lib/api', () => ({
  fetchNotifications: jest.fn(), fetchNotificationSummary: jest.fn(), getStoredUser: jest.fn(),
  markNotificationRead: jest.fn(), markAllNotificationsRead: jest.fn(),
}));
jest.mock('../../lib/notification-cache', () => ({
  readNotificationListCache: jest.fn(), writeNotificationListCache: jest.fn(),
  readNotificationSummaryCache: async () => null, writeNotificationSummaryCache: jest.fn(),
}));

const date = '2026-12-20T00:00:00.000Z';
const notice = (id: string): AppNotification => ({
  id, title: id, body: 'body', publishedAt: date, expiresAt: null, readAt: null, isRead: false,
});
const first = { notifications: [notice('one')], nextCursor: 'one' };
const diagnostic = new Error('SQLite /private/file HTTP 503');
let view: ReactTestRenderer;
const mount = async () => act(async () => { view = create(createElement(NotificationsScreen)); });
const content = () => view.root.findAllByType(Text).flatMap(node => node.children).join(' ');
const press = async (title: string) => act(async () => {
  const button = view.root.findAllByType(TouchableOpacity).find(node => node.findAllByProps({ children: title }).length);
  expect(button).toBeDefined();
  expect(button!.props.disabled).not.toBe(true);
  await button!.props.onPress();
});

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  mockLocale = 'zh';
  jest.resetAllMocks();
  jest.mocked(getStoredUser).mockResolvedValue({ id: 'owner', name: null, email: '' });
  jest.mocked(readNotificationListCache).mockResolvedValue(null);
  jest.mocked(fetchNotificationSummary).mockResolvedValue({ total: 1, unreadCount: 1, latestPublishedAt: date });
  jest.mocked(fetchNotifications).mockResolvedValue(first);
  jest.mocked(markNotificationRead).mockResolvedValue({ readAt: date });
  jest.mocked(markAllNotificationsRead).mockResolvedValue({ markedCount: 1 });
});
afterEach(async () => {
  expect(Alert.alert).not.toHaveBeenCalled();
  expect(content()).not.toMatch(/SQLite|private|503/);
  await act(async () => { view?.unmount(); });
});

test('cached content can be opened before the refresh settles and survives a refresh failure', async () => {
  let fail!: (reason: Error) => void;
  jest.mocked(readNotificationListCache).mockResolvedValue({ savedAt: Date.now(), data: first });
  jest.mocked(fetchNotifications).mockReturnValueOnce(new Promise<NotificationListResponse>((_, reject) => { fail = reject; }));
  await mount();
  expect(content()).toContain('one');
  await press('one');
  await act(async () => { fail(diagnostic); });
  expect(content()).toContain('收起');
  expect(content()).not.toContain('未读');
  expect(recordAppLog).toHaveBeenCalledWith('warn', expect.arrayContaining([diagnostic]));
  await press('刷新通知');
  expect(fetchNotifications).toHaveBeenLastCalledWith(null, 20, true);
  expect(content()).not.toContain('未读');
});

test('account read errors and failed list requests never become an empty inbox, and retry checks the account again', async () => {
  mockLocale = 'en';
  jest.mocked(getStoredUser).mockRejectedValueOnce(diagnostic);
  jest.mocked(fetchNotifications).mockRejectedValueOnce(diagnostic).mockResolvedValueOnce({ notifications: [], nextCursor: null });
  await mount();
  expect(content()).not.toContain('No notifications');
  expect(fetchNotifications).not.toHaveBeenCalled();
  await press('Reload');
  expect(content()).not.toContain('No notifications');
  expect(content()).toContain('Reload');
  await press('Reload');
  expect(content()).toContain('No notifications');
  expect(getStoredUser).toHaveBeenCalledTimes(3);
});

test('a missing account prompts sign-in without requesting notifications', async () => {
  jest.mocked(getStoredUser).mockResolvedValue(null);
  await mount();
  expect(content()).not.toContain('暂无通知');
  await press('登录');
  expect(mockPush).toHaveBeenCalledWith('/login');
  expect(fetchNotifications).not.toHaveBeenCalled();
});

test('an unavailable refresh or invalid response cannot confirm that an inbox is still empty', async () => {
  jest.mocked(fetchNotifications)
    .mockResolvedValueOnce({ notifications: [], nextCursor: null })
    .mockRejectedValueOnce(diagnostic)
    .mockResolvedValueOnce({ notifications: [], nextCursor: 'invalid' });
  await mount();
  expect(content()).toContain('暂无通知');
  await act(async () => { view.root.findByType(FlatList).props.onRefresh(); });
  expect(content()).not.toContain('暂无通知');
  await press('重新加载');
  expect(content()).not.toContain('暂无通知');
  await press('重新加载');
  expect(content()).toContain('one');
});

test('a bad cache, failed summary or failed cache write cannot hide a valid list', async () => {
  jest.mocked(readNotificationListCache).mockRejectedValueOnce(diagnostic);
  jest.mocked(fetchNotificationSummary).mockRejectedValueOnce(diagnostic);
  jest.mocked(writeNotificationListCache).mockRejectedValueOnce(diagnostic);
  await mount();
  expect(content()).toContain('one');
  expect(fetchNotifications).toHaveBeenCalledWith(null, 20, true);
  expect(writeNotificationSummaryCache).not.toHaveBeenCalled();
  expect(recordAppLog).toHaveBeenCalledTimes(3);
});

test('paging keeps the cursor on failure, retries explicitly and preserves a concurrent read receipt', async () => {
  let finish!: (value: { readAt: string }) => void;
  jest.mocked(markNotificationRead).mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  await mount();
  await press('one');
  jest.mocked(fetchNotifications).mockRejectedValueOnce(diagnostic)
    .mockResolvedValueOnce({ notifications: [notice('two')], nextCursor: null });
  await act(async () => { view.root.findByType(FlatList).props.onEndReached(); });
  await act(async () => { view.root.findByType(FlatList).props.onEndReached(); });
  expect(fetchNotifications).toHaveBeenCalledTimes(2);
  await press('加载更多');
  expect(fetchNotifications).toHaveBeenLastCalledWith('one', 20, true);
  await act(async () => { finish({ readAt: date }); });
  expect(content()).toContain('two');
  expect(content()).toContain('1 条未读');
  expect(writeNotificationListCache).toHaveBeenLastCalledWith('owner', {
    notifications: [{ ...notice('one'), isRead: true, readAt: date }, notice('two')], nextCursor: null,
  });
});

test('opening still works when marking fails and read-all retries without discarding unread state', async () => {
  jest.mocked(markNotificationRead).mockRejectedValueOnce(diagnostic);
  jest.mocked(markAllNotificationsRead).mockRejectedValueOnce(diagnostic);
  await mount();
  await press('one');
  expect(content()).toContain('收起');
  await press('全部已读');
  expect(content()).toContain('1 条未读');
  await press('重试全部已读');
  expect(content()).not.toContain('未读');
  expect(markAllNotificationsRead).toHaveBeenCalledTimes(2);
});
