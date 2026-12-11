import type { View } from 'react-native';
import { captureRef, releaseCapture } from 'react-native-view-shot';
import { isAvailableAsync, shareAsync } from 'expo-sharing';

export const canExportSentencePoster = true;

export async function exportSentencePoster(view: View) {
  if (!await isAvailableAsync()) throw new Error('设备当前无法打开图片分享菜单。');
  const uri = await captureRef(view, { format: 'png', result: 'tmpfile' });
  try {
    await shareAsync(uri, { mimeType: 'image/png', UTI: 'public.png', dialogTitle: '分享台词图片' });
  } catch (error) {
    releaseCapture(uri);
    throw error;
  }
}
