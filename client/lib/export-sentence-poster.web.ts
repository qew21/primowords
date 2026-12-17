import type { View } from 'react-native';
import html2canvas from 'html2canvas';
import { downloadPoster } from './download-poster.web';

export const canExportSentencePoster = true;

export async function exportSentencePoster(view: View, generated = false) {
  // React Native Web forwards a View ref to its host element.
  const element = view as unknown as HTMLElement;
  if (!(element instanceof HTMLElement)) throw new Error('未找到可导出的海报，请重新打开预览。');
  // Preserve fractional CSS bounds. html2canvas otherwise rounds up to a
  // whole CSS pixel, leaving a white strip below the full-bleed landscape.
  const { width, height } = element.getBoundingClientRect();
  const canvas = await html2canvas(element, { width, height, scale: 2, logging: false });
  downloadPoster(canvas, '原语单词-台词.png', generated);
}
