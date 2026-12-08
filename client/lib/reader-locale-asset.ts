import { Asset } from 'expo-asset';

export async function readReaderAsset(moduleId: number) {
  const response = await fetch(Asset.fromModule(moduleId).uri);
  if (!response.ok) throw new Error(`阅读语言资源读取失败（HTTP ${response.status}）`);
  return new Uint8Array(await response.arrayBuffer());
}
