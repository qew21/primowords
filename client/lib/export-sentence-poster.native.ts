import { File } from 'expo-file-system';
import { randomUUID } from 'expo-crypto';
import { markGeneratedImage } from '../agent/generated-image';
import type { View } from 'react-native';
import { captureRef, releaseCapture } from 'react-native-view-shot';
import { isAvailableAsync, shareAsync } from 'expo-sharing';

export const canExportSentencePoster = true;

export async function exportSentencePoster(view: View, generated = false) {
  if (!await isAvailableAsync()) throw new Error('设备当前无法打开图片分享菜单。');
  const uri = await captureRef(view, { format: 'png', result: 'tmpfile' });
  try {
    if (generated) {
      const file = new File(uri);
      const marked = markGeneratedImage(await file.bytes(), randomUUID());
      file.write(marked);
      if (file.size !== marked.length) throw new Error('图片标识写入失败，请重试。');
    }
    await shareAsync(uri, { mimeType: 'image/png', UTI: 'public.png', dialogTitle: '分享台词图片' });
  } catch (error) {
    releaseCapture(uri);
    throw error;
  }
}
