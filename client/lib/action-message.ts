import { recordAppLog } from './app-logger';

// Keep the cause in the diagnostic log, and describe the action the user can retry.
export function actionFailure(error: unknown, message: string): string {
  recordAppLog('warn', [message, error]);
  return message;
}

// Authentication responses include useful validation messages. Never append
// worker errors, database internals or provider diagnostics to the form.
export function authFailure(error: unknown, fallback: string): string {
  const detail = error instanceof Error ? error.message : '';
  if (/已有 OPFS/.test(detail)) return '请更新浏览器后重新打开，保留本站数据以便读取原有学习记录。';
  if (/其他窗口|其他页面/.test(detail)) return '其他页面更新了账号或学习记录，请刷新后重试。';
  if (/不完整|标记异常/.test(detail) && /数据库|IndexedDB/.test(detail)) return '暂时无法读取学习记录。请保留本站数据并联系支持。';
  if (/IndexedDB|OPFS|SQLite|getDirectory|QuotaExceeded|站点存储|SecurityError/i.test(detail)) {
    return '无法打开学习记录。请允许浏览器保存本站数据，检查可用空间后重试。';
  }
  if (/failed to fetch|network request failed|连接服务器/i.test(detail)) return '暂时无法连接，请检查网络后重试。';
  if (/invalid credentials|incorrect password|invalid email or password/i.test(detail)) return '账号或密码不正确，请重新输入。';
  if (!/[\u4e00-\u9fff]/.test(detail) || /Error|API|JSON|[{}]|https?:|服务器返回|服务端|缓存|迁移|队列|\n/i.test(detail)) return fallback;
  return detail;
}
