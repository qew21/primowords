import type { View } from 'react-native';
import { captureRef } from 'react-native-view-shot';

export const canExportSentencePoster = true;

export async function exportSentencePoster(view: View) {
  const url = await captureRef(view, { format: 'png', result: 'data-uri' });
  if (!url.startsWith('data:image/png;base64,')) throw new Error('浏览器未能生成 PNG 图片。');
  const link = document.createElement('a');
  link.href = url;
  link.download = '原语单词-台词.png';
  link.click();
}
