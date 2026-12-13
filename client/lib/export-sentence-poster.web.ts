import type { View } from 'react-native';
import html2canvas from 'html2canvas';
import { downloadPoster } from './download-poster.web';

export const canExportSentencePoster = true;

export async function exportSentencePoster(view: View) {
  // React Native Web forwards a View ref to its host element.
  const element = view as unknown as HTMLElement;
  if (!(element instanceof HTMLElement)) throw new Error('未找到可导出的海报，请重新打开预览。');
  const canvas = await html2canvas(element, { scale: 2, logging: false });
  downloadPoster(canvas, '原语单词-台词.png');
}
