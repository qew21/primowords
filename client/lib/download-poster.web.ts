export function downloadPoster(canvas: HTMLCanvasElement, filename: string) {
  const url = canvas.toDataURL('image/png');
  if (!url.startsWith('data:image/png;base64,')) throw new Error('浏览器未能生成 PNG 图片。');
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
}
