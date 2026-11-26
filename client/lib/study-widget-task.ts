/* eslint-disable @typescript-eslint/no-unused-vars -- Browser builds reject this native-only action without reading its payload. */
export async function handleStudyWidgetRating(_data?: unknown): Promise<never> {
  throw new Error('桌面评分只支持原生 App。');
}
