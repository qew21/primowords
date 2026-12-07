import { Ionicons } from '@expo/vector-icons';

export function ReaderControlIcon({ kind, size = 22, color }: { kind: 'back' | 'forward' | 'close'; size?: number; color: string }) {
  const name = kind === 'back' ? 'chevron-back' : kind === 'forward' ? 'chevron-forward' : 'close';
  return <Ionicons accessible={false} name={name} size={size} color={color} />;
}
