import { Image } from 'react-native';

export function PosterImage({ source, label, onLoad, onError }: {
  source: number | string;
  label?: string;
  onLoad: () => void;
  onError: () => void;
}) {
  return <Image source={typeof source === 'string' ? { uri: source } : source} accessible={!!label}
    alt={label ?? ''} accessibilityLabel={label} fadeDuration={0} resizeMode="stretch"
    style={{ width: '100%', height: '100%' }} onLoad={onLoad} onError={onError} />;
}
