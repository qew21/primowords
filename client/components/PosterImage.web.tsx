import { Asset } from 'expo-asset';

// html2canvas rasterizes RN Web's CSS background images at preview resolution.
// A plain image keeps the original 3x artwork available for the PNG export.
export function PosterImage({ source, label, onLoad, onError }: {
  source: number | string;
  label?: string;
  onLoad: () => void;
  onError: () => void;
}) {
  const src = typeof source === 'string' ? source : Asset.fromModule(source).uri;
  return <img src={src} alt={label ?? ''} style={{ display: 'block', width: '100%', height: '100%' }}
    onLoad={onLoad} onError={onError} />;
}
