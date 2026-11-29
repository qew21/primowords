export const FEEDBACK_IMAGE_MAX_TOTAL_BYTES = 8 * 1024 * 1024;
export const FEEDBACK_VIDEO_MAX_BYTES = 16 * 1024 * 1024;
export const FEEDBACK_MAX_IMAGE_ATTACHMENTS = 10;
export const FEEDBACK_JSON_MAX_BYTES = 512 * 1024;
// Reserve enough room for 60,000 Unicode log characters, text fields and
// multipart boundaries alongside the largest supported 16 MiB video.
export const FEEDBACK_MULTIPART_MAX_BYTES = FEEDBACK_VIDEO_MAX_BYTES + 512 * 1024;

export type FeedbackMediaKind = 'image' | 'video';

export function validateFeedbackAttachmentSelection(
  attachments: readonly { kind: FeedbackMediaKind; size: number }[],
) {
  if (!attachments.length) return 'missing';
  if (attachments.length > FEEDBACK_MAX_IMAGE_ATTACHMENTS) return 'too-many';
  if (attachments.some(({ size }) => !Number.isSafeInteger(size) || size <= 0)) return 'invalid-size';

  const videos = attachments.filter(({ kind }) => kind === 'video');
  if (videos.length) {
    if (videos.length > 1) return 'too-many-videos';
    if (attachments.length !== 1) return 'mixed-media';
    return videos[0].size > FEEDBACK_VIDEO_MAX_BYTES ? 'video-too-large' : null;
  }

  const totalImageBytes = attachments.reduce((total, { size }) => total + size, 0);
  return totalImageBytes > FEEDBACK_IMAGE_MAX_TOTAL_BYTES ? 'images-too-large' : null;
}
