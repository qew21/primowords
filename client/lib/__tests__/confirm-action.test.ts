import { Alert, Platform } from 'react-native';
import { confirmAction, showActionError } from '../confirm-action';

jest.mock('react-native', () => ({ Platform: { OS: 'web' }, Alert: { alert: jest.fn() } }), { virtual: true });
const original = Object.getOwnPropertyDescriptor(globalThis, 'window');
afterEach(() => {
  if (original) Object.defineProperty(globalThis, 'window', original);
  else Reflect.deleteProperty(globalThis, 'window');
  Object.assign(Platform, { OS: 'web' });
});

test('each destructive action needs fresh approval on Web, including after cancelling', () => {
  const confirm = jest.fn().mockReturnValueOnce(false).mockReturnValueOnce(true).mockReturnValueOnce(false);
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { confirm } });
  const run = jest.fn();
  const attempt = () => confirmAction(true, 'Discard?', 'Cannot be recovered.', 'Discard', run);
  attempt();
  expect(run).not.toHaveBeenCalled();
  attempt();
  attempt();
  expect(run).toHaveBeenCalledTimes(1);
  expect(confirm).toHaveBeenCalledTimes(3);
  expect(Alert.alert).not.toHaveBeenCalled();
});

test('Web reports validation errors without treating them as confirmations', () => {
  const alert = jest.fn();
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { alert } });
  showActionError('请输入密码', '删除账号前，需要验证当前密码。');
  expect(alert).toHaveBeenCalledWith('请输入密码\n\n删除账号前，需要验证当前密码。');
});

test('native cancel and confirm remain separate actions', () => {
  Object.assign(Platform, { OS: 'android' });
  const run = jest.fn();
  confirmAction(false, '退出登录？', '需要重新登录。', '退出登录', run);
  const options = jest.mocked(Alert.alert).mock.calls[0][2]!;
  expect(options[0].style).toBe('cancel');
  expect(run).not.toHaveBeenCalled();
  expect(options[1].style).toBe('destructive');
  options[1].onPress?.();
  expect(run).toHaveBeenCalledTimes(1);
});
