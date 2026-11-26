import { View, type ColorValue } from 'react-native';

// One joined border corner avoids a seam between independently rotated strokes.
export function DisclosureChevron({ color, direction = 'down', size = 24 }: { color: ColorValue; direction?: 'down' | 'right'; size?: number }) {
  const scale = size / 24;
  return <View accessible={false} pointerEvents="none" style={{ width: size, height: size, transform: [{ rotate: direction === 'right' ? '-90deg' : '0deg' }] }}>
    <View style={{ position: 'absolute', left: 7.5 * scale, top: 5 * scale, width: 9 * scale, height: 9 * scale, borderRightWidth: Math.max(1.5, 2 * scale), borderBottomWidth: Math.max(1.5, 2 * scale), borderColor: color, borderBottomRightRadius: scale, transform: [{ rotate: '45deg' }] }} />
  </View>;
}
