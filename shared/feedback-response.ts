export function feedbackSubmissionErrorMessage(status: number, body: unknown, retryAfterSecs?: number) {
  const payload = body && typeof body === 'object' && !Array.isArray(body)
    ? body as Record<string, unknown>
    : {};
  if (payload.code === 'FEEDBACK_IMAGES_TOO_LARGE') {
    return '所选图片总计超过 8 MB，请减少图片或移除部分附件。';
  }
  if (payload.code === 'FEEDBACK_VIDEO_TOO_LARGE') {
    return '视频超过 16 MB，请选择不超过 16 MB 的视频。';
  }
  if (payload.code === 'FEEDBACK_ATTACHMENT_TOO_LARGE') {
    return '附件超出大小限制：图片总计 8 MB，单个视频 16 MB。';
  }
  if (payload.code === 'FEEDBACK_ATTACHMENT_SELECTION_INVALID') {
    return '图片和视频不能同时提交，请先移除当前附件再切换类型。';
  }
  if (payload.code === 'FEEDBACK_ATTACHMENT_COUNT_EXCEEDED') {
    return '最多选择 10 张图片。';
  }
  if (payload.code === 'FEEDBACK_TOO_MANY_VIDEOS') {
    return '每次只能选择一个视频。';
  }
  if (payload.code === 'FEEDBACK_UNSUPPORTED_ATTACHMENT') {
    return '附件格式不受支持，请选择提示中列出的图片或视频格式。';
  }
  if (payload.code === 'FEEDBACK_INVALID_PAYLOAD') {
    return '反馈内容格式无效，请检查标题和内容后重试。';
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
