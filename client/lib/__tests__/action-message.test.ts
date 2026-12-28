import { actionFailure, authFailure } from '../action-message';
import { recordAppLog } from '../app-logger';

jest.mock('../app-logger', () => ({ recordAppLog: jest.fn() }));

test('technical details stay in diagnostics', () => {
  const failure = new Error('SQLITE_BUSY: study.db');
  expect(actionFailure(failure, '请稍后重试。')).toBe('请稍后重试。');
  expect(recordAppLog).toHaveBeenCalledWith('warn', ['请稍后重试。', failure]);
});

test('login preserves actionable messages without exposing browser internals', () => {
  const message = (text: string) => authFailure(new Error(text), '登录失败，请重试。');
  expect(message('验证码已过期，请重新获取')).toBe('验证码已过期，请重新获取');
  expect(message('TypeError: navigator.storage.getDirectory is not a function')).toContain('保存本站数据');
  expect(message('无法打开 IndexedDB。Error: 数据库不完整')).toContain('保留本站数据');
  expect(message('此浏览器已有 OPFS 学习记录')).toContain('更新浏览器');
  expect(message('Invalid credentials')).toContain('账号或密码');
  expect(message('SQLiteErrorException: sqlite3_open_v2')).not.toMatch(/sqlite/i);
  expect(message('Error: 服务器返回 JSON 错误')).toBe('登录失败，请重试。');
  expect(message('请求处理失败，内部节点 db-prod-7 连接中断')).toBe('登录失败，请重试。');
  expect(message('验证码无效，内部节点 db-prod-7')).toBe('验证码无效或已过期，请重新获取。');
  expect(message('Too many requests. Retry in 39s')).toBe('操作过于频繁，请稍后再试。');
});
