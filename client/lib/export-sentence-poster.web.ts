import type { View } from 'react-native';
import html2canvas from 'html2canvas';

export const canExportSentencePoster = true;

export async function exportSentencePoster(view: View) {
  // React Native Web forwards a View ref to its host element.
  const element = view as unknown as HTMLElement;
  if (!(element instanceof HTMLElement)) throw new Error('未找到可导出的海报，请重新打开预览。');
  const canvas = await html2canvas(element, { scale: 2, logging: false });
  const url = canvas.toDataURL('image/png');
  if (!url.startsWith('data:image/png;base64,')) throw new Error('浏览器未能生成 PNG 图片。');
  const link = document.createElement('a');
  link.href = url;
  link.download = '原语单词-台词.png';
  link.click();
}
