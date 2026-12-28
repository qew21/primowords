import type { AppLocale } from '../../shared/preferences';
import { recordAppLog } from './app-logger';

// Never expose a backend or proxy response, including a localized one.
export class FeedbackSubmissionError extends Error {
  constructor(public readonly status: number, public readonly code?: string, public readonly retryAfter?: number) {
    super(`Feedback not confirmed (HTTP ${status})`);
    this.name = 'FeedbackSubmissionError';
  }
}

export function feedbackFailureMessage(error: unknown, locale: AppLocale) {
  const zh = locale === 'zh';
  recordAppLog('warn', ['[feedback] submit', error]);
  if (error instanceof FeedbackSubmissionError) {
    if (error.status === 401) return zh ? '请重新登录后提交。' : 'Sign in again to send feedback.';
    if (error.status === 429) {
      if (error.retryAfter) return zh ? `请在 ${error.retryAfter} 秒后重试。` : `Try again in ${error.retryAfter} seconds.`;
      return zh ? '请稍后再提交。' : 'Please try again later.';
    }
    if (error.status === 413) return zh ? '请减少附件或取消附带日志后再提交。' : 'Remove attachments or logs and try again.';
    if (error.status === 400) {
      if (error.code?.startsWith('FEEDBACK_ATTACHMENT') || error.code === 'FEEDBACK_UNSUPPORTED_ATTACHMENT') {
        return zh ? '请选择其他图片或视频后再提交。' : 'Choose a different image or video and try again.';
      }
      return zh ? '请检查标题和内容后再提交。' : 'Check the title and message and try again.';
    }
  }
  // Loss of the response does not establish that the server failed to save.
  return zh ? '暂时无法确认是否送达。内容已保留，请稍后再试。' : 'Delivery could not be confirmed. Your draft is still here. Try again later.';
}
