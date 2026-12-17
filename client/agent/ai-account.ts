import { getReadingProgressSnapshot } from '../lib/reading-progress';
import { BrowserAiConfigError } from './ai-config';

// SecureStore keys must use only ASCII letters, numbers, dots, underscores and hyphens.
export function credentialId() {
  const account = getReadingProgressSnapshot().account;
  if (!account) throw new BrowserAiConfigError('请登录后再设置 AI。');
  return 'primowords.story.ai.v1.deepseek.' + Array.from(account, c => c.codePointAt(0)!.toString(16)).join('-');
}
