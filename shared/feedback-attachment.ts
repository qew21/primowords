export const FEEDBACK_IMAGE_MAX_TOTAL_BYTES = 8 * 1024 * 1024;
export const FEEDBACK_VIDEO_MAX_BYTES = 16 * 1024 * 1024;
export const FEEDBACK_MAX_IMAGE_ATTACHMENTS = 10;
export const FEEDBACK_JSON_MAX_BYTES = 512 * 1024;
export const FEEDBACK_IMAGE_ACCEPT = [
  '.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp', '.tif', '.tiff', '.heic', '.heif', '.avif',
  'image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/bmp', 'image/tiff', 'image/heic', 'image/heif', 'image/avif',
].join(',');
export const FEEDBACK_VIDEO_ACCEPT = [
  '.mp4', '.mov', '.webm', '.3gp', '.3g2', '.avi',
  'video/mp4', 'video/quicktime', 'video/webm', 'video/3gpp', 'video/3gpp2', 'video/x-msvideo',
].join(',');
// Reserve enough room for 60,000 Unicode log characters, text fields and
// multipart boundaries alongside the largest supported 16 MiB video.
export const FEEDBACK_MULTIPART_MAX_BYTES = FEEDBACK_VIDEO_MAX_BYTES + 512 * 1024;

export type FeedbackMediaKind = 'image' | 'video';

// Keep these signatures aligned with identifyFeedbackMedia in the API route.
export function isSupportedFeedbackAttachmentSignature(kind: FeedbackMediaKind, bytes: Uint8Array) {
  const startsWith = (...values: number[]) => values.every((value, index) => bytes[index] === value);
  const ascii = (start: number, length: number) => String.fromCharCode(...bytes.subarray(start, start + length));
  if (kind === 'image') {
    if (startsWith(0xff, 0xd8, 0xff) || startsWith(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return true;
    if (['GIF87a', 'GIF89a'].includes(ascii(0, 6))) return true;
    if (ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP') return true;
    if (ascii(0, 2) === 'BM') return true;
    if (startsWith(0x49, 0x49, 0x2a, 0x00) || startsWith(0x4d, 0x4d, 0x00, 0x2a)
      || startsWith(0x49, 0x49, 0x2b, 0x00) || startsWith(0x4d, 0x4d, 0x00, 0x2b)) return true;
  }
  if (kind === 'video') {
    if (ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'AVI ') return true;
    if (startsWith(0x1a, 0x45, 0xdf, 0xa3) && ascii(0, Math.min(64, bytes.length)).includes('webm')) return true;
  }

  if (bytes.length < 16 || ascii(4, 4) !== 'ftyp') return false;
  const majorBrand = ascii(8, 4);
  const brands = [majorBrand];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const brandEnd = Math.min(view.getUint32(0, false), bytes.length, 128);
  for (let index = 16; index + 4 <= brandEnd; index += 4) brands.push(ascii(index, 4));
  if (kind === 'image') {
    return brands.some(brand => ['avif', 'avis', 'heic', 'heix', 'hevc', 'hevx', 'heif', 'heis', 'mif1', 'mif2', 'msf1'].includes(brand));
  }
  if (majorBrand === 'qt  ') return true;
  if (brands.some(brand => /^3gp[4-9]$/u.test(brand) || ['3g2a', '3g2b'].includes(brand))) return true;
  return brands.some(brand => ['isom', 'iso2', 'mp41', 'mp42', 'avc1', 'hvc1', 'dash'].includes(brand));
}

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
