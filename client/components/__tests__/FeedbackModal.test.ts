import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { Platform, Text, TouchableOpacity } from 'react-native';
import { FeedbackModal } from '../FeedbackModal';
import { recordAppLog } from '../../lib/app-logger';
import { ApiResponseError, renewNativeSession, submitFeedback } from '../../lib/api';
import { FeedbackSubmissionError } from '../../lib/feedback-message';
import { launchImageLibraryAsync, type ImagePickerResult } from 'expo-image-picker';

let mockExpired = false;
let mockSize = 4096;
const mockRead = jest.fn();
const mockClose = jest.fn();
const onClose = jest.fn();
jest.mock('react-native', () => ({
  Platform: { OS: 'ios' }, Keyboard: { dismiss: jest.fn() }, StyleSheet: { create: (styles: unknown) => styles },
  Modal: 'Modal', Text: 'Text', View: 'View', TouchableOpacity: 'TouchableOpacity',
}));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 59, bottom: 34 }) }));
jest.mock('../KeyboardViewport', () => ({ KeyboardViewport: 'Viewport', FormScrollView: 'FormScrollView', FormInput: 'FormInput' }));
jest.mock('../AppThemeProvider', () => ({ useThemeStyles: () => ({}), useAppTheme: () => ({ colors: {} }) }));
jest.mock('../UpdateProvider', () => ({ useUpdateManager: () => ({ versionInfo: { appVersion: '1.0.53' } }) }));
jest.mock('../../lib/api', () => ({
  ApiResponseError: class extends Error { constructor(message: string, public status: number) { super(message); } },
  getNativeSessionExpired: () => mockExpired,
  renewNativeSession: jest.fn(async () => { mockExpired = false; }),
  submitFeedback: jest.fn(),
}));
jest.mock('../../lib/app-logger', () => ({ getRecentAppLogs: () => ['log entry'], recordAppLog: jest.fn() }));
jest.mock('../../lib/app-log-file', () => ({}));
jest.mock('../../theme', () => ({ spacing: { md: 16 } }));
jest.mock('expo-image-picker', () => ({ launchImageLibraryAsync: jest.fn() }));
jest.mock('expo-file-system', () => ({
  File: class {
    get size() { return mockSize; }
    open() { return { readBytes: mockRead, close: mockClose }; }
    slice() { throw new Error('Native Blob cannot accept typed arrays'); }
  },
}));

const image = { uri: 'file:///camera/test.jpg', width: 10, height: 10, type: 'image' as const, fileName: 'test.jpg', mimeType: 'image/jpeg' };
const diagnostic = new Error('SQLite /private/path HTTP 503');
const success = { success: true, notificationSent: true };
const send = jest.mocked(submitFeedback);
const pick = jest.mocked(launchImageLibraryAsync);
let view: ReactTestRenderer;
const modal = (visible: boolean, locale: 'zh' | 'en' = 'zh') => createElement(FeedbackModal, { visible, locale, onClose });
const mount = async (locale: 'zh' | 'en' = 'zh') => act(async () => { view = create(modal(true, locale)); });
const reopen = async () => {
  await act(async () => { view.update(modal(false)); });
  await act(async () => { view.update(modal(true)); });
};
const input = (accessibilityLabel: string) => view.root.findByProps({ accessibilityLabel }).props;
const enter = (label: string, value: string) => act(() => { input(label).onChangeText(value); });
const content = () => view.root.findAllByType(Text).flatMap(node => node.children).join(' ');
const button = (title: string) => view.root.findAllByType(TouchableOpacity)
  .find(node => node.findAllByProps({ children: title }).length > 0)!.props;
const press = async (title: string) => act(async () => {
  expect(button(title).disabled).not.toBe(true);
  button(title).onPress();
});
const renewal = () => view.root.findAll(node => typeof node.props.onRenewed === 'function');

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  jest.clearAllMocks();
  Object.assign(Platform, { OS: 'ios' });
  mockExpired = false;
  mockSize = 4096;
  mockRead.mockReset().mockReturnValue(new Uint8Array([0xff, 0xd8, 0xff]));
  send.mockReset().mockResolvedValue(success);
  pick.mockReset().mockResolvedValue({ canceled: false, assets: [image] });
});
afterEach(async () => { await act(async () => { view?.unmount(); }); });

test.each(['ios', 'android'])('%s uses bounded reads and submits native file descriptors with no logs by default', async os => {
  Object.assign(Platform, { OS: os });
  await mount();
  enter('反馈内容', ' draft ');
  await press('选择图片');
  expect(mockRead).toHaveBeenCalledWith(128);
  expect(mockClose).toHaveBeenCalledTimes(1);
  expect(content()).toContain('test.jpg');
  send.mockResolvedValueOnce({ success: true, notificationSent: false });
  await press('提交');
  expect(send).toHaveBeenCalledWith(expect.objectContaining({ content: 'draft', diagnosticLogs: undefined }),
    [{ uri: image.uri, name: image.fileName, type: image.mimeType }]);
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(input('反馈内容').value).toBe('');
  expect(content()).not.toMatch(/test.jpg|邮件/);
  expect(recordAppLog).toHaveBeenCalled();
});

test('rejects oversized files before opening, closes unreadable handles, then accepts a valid video', async () => {
  await mount();
  mockSize = 8 * 1024 * 1024 + 1;
  await press('选择图片');
  expect(mockRead).not.toHaveBeenCalled();
  expect(content()).toContain('图片总计超过');
  mockSize = 1024;
  mockRead.mockImplementationOnce(() => { throw diagnostic; });
  await press('选择图片');
  expect(mockClose).toHaveBeenCalledTimes(1);
  expect(recordAppLog).toHaveBeenCalledWith('warn', expect.arrayContaining([diagnostic]));
  expect(content()).not.toContain('SQLite');
  pick.mockResolvedValueOnce({ canceled: false, assets: [{ ...image, type: 'video', mimeType: 'video/mp4', fileName: 'clip.mp4' }] });
  mockRead.mockReturnValueOnce(new Uint8Array([0, 0, 0, 16, 102, 116, 121, 112, 105, 115, 111, 109, 0, 0, 0, 0]));
  await press('选择视频');
  expect(content()).toContain('clip.mp4');
  expect(mockClose).toHaveBeenCalledTimes(2);
});

test('web keeps the browser File and does not send a draft to an offline preview', async () => {
  Object.assign(Platform, { OS: 'web' });
  const file = new File([new Uint8Array([0xff, 0xd8, 0xff])], 'photo.jpg', { type: 'image/jpeg' });
  let change!: () => void;
  const picker = {
    style: {}, files: [file], remove: jest.fn(), click: () => change(),
    addEventListener(event: string, callback: () => void) { if (event === 'change') change = callback; },
  };
  Object.assign(globalThis, {
    document: { createElement: () => picker, body: { append: jest.fn() } },
    window: { addEventListener: jest.fn(), removeEventListener: jest.fn() },
  });
  try {
    await mount('en');
    enter('Details', 'draft');
    await press('Choose images');
    expect(content()).toContain('photo.jpg');
    expect(mockRead).not.toHaveBeenCalled();
    expect(pick).not.toHaveBeenCalled();
    send.mockResolvedValueOnce({ localMode: true });
    await press('Submit');
    expect(onClose).not.toHaveBeenCalled();
    expect(input('Details').value).toBe('draft');
    expect(content()).toContain('Connect to the internet');
    await press('Submit');
    expect(send.mock.calls[1][1]?.[0]).toBe(file);
    expect(onClose).toHaveBeenCalledTimes(1);
  } finally {
    Reflect.deleteProperty(globalThis, 'document');
    Reflect.deleteProperty(globalThis, 'window');
  }
});

test('a confirmed expiration keeps the title, content and files until a separate post-renewal submit', async () => {
  await mount();
  expect(renewal()).toHaveLength(0);
  enter('标题', 'Login issue');
  enter('反馈内容', 'draft');
  await press('选择图片');
  send.mockImplementationOnce(async () => { mockExpired = true; throw new FeedbackSubmissionError(401); });
  await press('提交');
  expect(renewal()).toHaveLength(0);
  expect(content()).not.toMatch(/unauthorized|401|Please retry/);
  expect(content()).not.toContain('提交');
  expect(view.root.findAllByProps({ accessibilityLabel: '当前密码' })).toHaveLength(0);
  await press('重新登录');
  expect(renewal()).toHaveLength(1);
  await press('返回反馈');
  expect(input('反馈内容').value).toBe('draft');
  await press('重新登录');
  jest.mocked(renewNativeSession).mockRejectedValueOnce(new ApiResponseError('private detail', 401));
  enter('当前密码', 'first');
  await press('确认登录');
  expect(content()).not.toContain('private detail');
  expect(input('当前密码').value).toBe('');
  enter('当前密码', 'second');
  await press('确认登录');
  expect(renewNativeSession).toHaveBeenCalledTimes(2);
  expect(send).toHaveBeenCalledTimes(1);
  expect(onClose).not.toHaveBeenCalled();
  expect(input('标题').value).toBe('Login issue');
  expect(input('反馈内容').value).toBe('draft');
  expect(content()).toContain('test.jpg');
  await press('提交');
  expect(send.mock.calls[1]).toEqual(send.mock.calls[0]);
  expect(onClose).toHaveBeenCalledTimes(1);
});

test('a known expired session offers recovery on open without sending anything', async () => {
  mockExpired = true;
  await mount('en');
  enter('Details', 'draft');
  expect(content()).not.toContain('Submit');
  await press('Sign in again');
  expect(renewal()[0].props.locale).toBe('en');
  expect(send).not.toHaveBeenCalled();
});

test('text-only feedback retains an overlong paste for editing and only sends explicitly selected logs', async () => {
  Object.assign(Platform, { OS: 'harmony' });
  await mount('en');
  expect(content()).not.toMatch(/Choose images|Choose video/);
  enter('Details', 'a'.repeat(5001));
  expect(input('Details').value).toHaveLength(5001);
  expect(button('Submit').disabled).toBe(true);
  enter('Details', 'a'.repeat(5000));
  act(() => { view.root.findByProps({ accessibilityRole: 'checkbox' }).props.onPress(); });
  send.mockRejectedValueOnce(diagnostic);
  await press('Submit');
  expect(send).toHaveBeenCalledWith(expect.objectContaining({ content: 'a'.repeat(5000), diagnosticLogs: 'log entry' }), []);
  expect(content()).toContain('Delivery could not be confirmed');
  expect(content()).not.toMatch(/SQLite|503/);
  expect(renewal()).toHaveLength(0);
  expect(input('Details').value).toHaveLength(5000);
  await press('Submit');
  expect(onClose).toHaveBeenCalledTimes(1);
});

test('reopening keeps the draft but never applies a dismissed picker result or reattaches logs', async () => {
  await mount();
  enter('标题', 'title');
  enter('反馈内容', 'body');
  act(() => { view.root.findByProps({ accessibilityRole: 'checkbox' }).props.onPress(); });
  let finish!: (result: ImagePickerResult) => void;
  pick.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  await press('选择图片');
  expect(content()).not.toContain('正在选择视频');
  await press('关闭');
  await reopen();
  await act(async () => { finish({ canceled: false, assets: [image] }); });
  expect(content()).not.toContain('test.jpg');
  expect(input('标题').value).toBe('title');
  expect(input('反馈内容').value).toBe('body');
  expect(view.root.findByProps({ accessibilityRole: 'checkbox' }).props.accessibilityState.checked).toBe(false);
});

test('a double tap sends once and a late acknowledgement cannot close a reopened form', async () => {
  await mount();
  enter('反馈内容', 'body');
  let finish!: (value: typeof success) => void;
  send.mockReturnValueOnce(new Promise<typeof success>(resolve => { finish = resolve; }));
  const submit = button('提交').onPress;
  await act(async () => { submit(); submit(); });
  expect(send).toHaveBeenCalledTimes(1);
  await press('关闭');
  await reopen();
  expect(input('反馈内容').editable).toBe(false);
  await act(async () => { finish(success); });
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(input('反馈内容').editable).toBe(true);
  expect(input('反馈内容').value).toBe('');
});
