import { Asset } from 'expo-asset';
import { File } from 'expo-file-system';

export async function readReaderAsset(moduleId: number) {
  const asset = await Asset.fromModule(moduleId).downloadAsync();
  if (!asset.localUri) throw new Error('阅读语言资源文件不可用，请重试。');
  return new File(asset.localUri).bytes();
}
