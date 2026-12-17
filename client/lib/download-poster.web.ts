import { markGeneratedImage } from '../agent/generated-image';

export function downloadPoster(canvas: HTMLCanvasElement, filename: string, generated = false) {
  const data = canvas.toDataURL('image/png');
  if (!data.startsWith('data:image/png;base64,')) throw new Error('浏览器未能生成 PNG 图片。');
  const link = document.createElement('a');
  if (generated) {
    const png = Uint8Array.from(atob(data.slice(data.indexOf(',') + 1)), c => c.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([markGeneratedImage(png, crypto.randomUUID())], {type: 'image/png'}));
    link.href = url;
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  } else link.href = data;
  link.download = filename;
  link.click();
}
