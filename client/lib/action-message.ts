import { recordAppLog } from './app-logger';

// Keep the cause in the diagnostic log, and describe the action the user can retry.
export function actionFailure(error: unknown, message: string): string {
  recordAppLog('warn', [message, error]);
  return message;
}

// Match known conditions to copy owned by the client. Even a localized
// response may contain a provider error, host name or internal identifiers.
export function authFailure(error: unknown, fallback: string): string {
  recordAppLog('warn', ['[auth] request failed', error]);
  const detail = error instanceof Error ? error.message : '';
  if (/已有 OPFS/.test(detail)) return '请更新浏览器后重新打开，保留本站数据以便读取原有学习记录。';
  if (/其他窗口|其他页面/.test(detail)) return '其他页面更新了账号或学习记录，请刷新后重试。';
  if (/不完整|标记异常/.test(detail) && /数据库|IndexedDB/.test(detail)) return '暂时无法读取学习记录。请保留本站数据并联系支持。';
  if (/IndexedDB|OPFS|SQLite|getDirectory|QuotaExceeded|站点存储|SecurityError/i.test(detail)) {
    return '无法打开学习记录。请允许浏览器保存本站数据，检查可用空间后重试。';
  }
  if (/failed to fetch|network request failed|连接服务器/i.test(detail)) return '暂时无法连接，请检查网络后重试。';
  if (/invalid credentials|incorrect password|invalid email or password/i.test(detail)) return '账号或密码不正确，请重新输入。';
  if (/验证码已过期/.test(detail)) return '验证码已过期，请重新获取';
  if (/验证码无效|验证码错误|verification code is invalid or expired/i.test(detail)) return '验证码无效或已过期，请重新获取。';
  if (/请求过于频繁|too many requests|发送过于频繁/i.test(detail)) return '操作过于频繁，请稍后再试。';
  if (/手机号注册暂未开放/.test(detail)) return '请改用邮箱注册。';
  if (/手机号验证码暂不可用/.test(detail)) return '请使用邮箱找回密码，或稍后重试。';
  if (/无法解析|账号资料无效/.test(detail)) return '暂时无法读取账号信息，请重新登录。';
  if (/未保存登录会话/.test(detail)) return '请允许浏览器保存本站 Cookie 后重新登录。';
  if (/could not create account/i.test(detail)) return '请检查注册信息，已有账号可直接登录。';
  return fallback;
}
