// Only optional exporters can supply metadata for generated images.
export function markGeneratedImage(_png: Uint8Array, _id: string): Uint8Array<ArrayBuffer> {
  void _png;
  void _id;
  throw new Error('当前版本不支持导出生成图片。');
}
