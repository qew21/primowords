import { Asset } from 'expo-asset';
import type { KoreanReaderKind, KoreanReaderScope, ReaderAssetName } from './reader-locales';

export const readKoreanReaderScope: ((kind: KoreanReaderKind, id: string) => Promise<KoreanReaderScope | null>) | undefined = undefined;

export async function readReaderAsset(name: ReaderAssetName) {
  /* eslint-disable @typescript-eslint/no-require-imports -- Metro needs literal asset paths. */
  const moduleId: number = name === 'genshin-reader-locales-v1.json.gz'
    ? require('../assets/genshin-reader-locales-v1.json.gz')
    : require('../assets/genshin-localized-audio-ids-v1.json.gz');
  /* eslint-enable @typescript-eslint/no-require-imports */
  const response = await fetch(Asset.fromModule(moduleId).uri);
  if (!response.ok) throw new Error(`阅读语言资源读取失败（HTTP ${response.status}）`);
  return new Uint8Array(await response.arrayBuffer());
}
