export function feedbackSubmissionErrorMessage(status: number, body: unknown, retryAfterSecs?: number) {
  const payload = body && typeof body === 'object' && !Array.isArray(body)
    ? body as Record<string, unknown>
    : {};
  if (payload.code === 'FEEDBACK_ATTACHMENT_TOO_LARGE') {
    return '附件超过 8 MB，请选择不超过 8 MB 的图片或视频。';
  }
  if (status === 413 || payload.code === 'FEEDBACK_REQUEST_TOO_LARGE') {
    return typeof payload.error === 'string'
      ? payload.error
      : '整条反馈请求超过服务器接收上限，请关闭最近日志或移除附件后重试。';
  }
  const message = typeof payload.error === 'string' ? payload.error : 'Failed to submit feedback';
  if (status === 429 && retryAfterSecs && !/\d+\s*秒/u.test(message)) {
    return `${message}（${retryAfterSecs} 秒后可重试）`;
  }
  return message;
}
