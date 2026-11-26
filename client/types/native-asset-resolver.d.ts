declare module '@react-native/assets-registry/registry' {
  export type PackagerAsset = {
    __packager_asset: boolean;
    fileSystemLocation: string;
    httpServerLocation: string;
    width: number | null;
    height: number | null;
    scales: number[];
    hash: string;
    name: string;
    type: string;
    resolver?: 'android' | 'generic';
  };

  export function getAssetByID(assetId: number): PackagerAsset | undefined;
}

declare module 'react-native/Libraries/Image/AssetSourceResolver' {
  import type { PackagerAsset } from '@react-native/assets-registry/registry';

  export type ResolvedAssetSource = {
    __packager_asset: boolean;
    width?: number | null;
    height?: number | null;
    uri: string;
    scale: number;
  };

  export default class AssetSourceResolver {
    constructor(serverUrl: string | null, jsbundleUrl: string | null, asset: PackagerAsset);
    resourceIdentifierWithoutScale(): ResolvedAssetSource;
  }
}
