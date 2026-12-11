import { Asset } from 'expo-asset';
import { File } from 'expo-file-system';
import type { KoreanReaderKind, KoreanReaderScope, ReaderAssetName } from './reader-locales';

export const readKoreanReaderScope: ((kind: KoreanReaderKind, id: string) => Promise<KoreanReaderScope | null>) | undefined = undefined;

export async function readReaderAsset(name: ReaderAssetName) {
  /* eslint-disable @typescript-eslint/no-require-imports -- Metro needs literal asset paths. */
  const moduleId: number = name === 'genshin-reader-locales-v1.json.gz'
    ? require('../assets/genshin-reader-locales-v1.json.gz')
    : require('../assets/genshin-localized-audio-ids-v1.json.gz');
  /* eslint-enable @typescript-eslint/no-require-imports */
  const asset = await Asset.fromModule(moduleId).downloadAsync();
  if (!asset.localUri) throw new Error('阅读语言资源文件不可用，请重试。');
  return new File(asset.localUri).bytes();
}
