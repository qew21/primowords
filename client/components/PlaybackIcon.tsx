import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, View, type ColorValue } from 'react-native';
import { useAppTheme } from './AppThemeProvider';

export function PlaybackIcon({ state, size = 14, color: suppliedColor }: {
  state: 'play' | 'speech' | 'pause' | 'stop' | 'previous' | 'next' | 'up' | 'down' | 'close';
  size?: number;
  color?: ColorValue;
}) {
  const { colors } = useAppTheme();
  const color = suppliedColor ?? colors.primaryDark;

  // Original voice audio and pronunciation/synthesis keep distinct idle symbols.
  if (state === 'speech') return <Ionicons name="volume-medium-outline" size={size + 6} color={color} />;
  if (state === 'pause') return <View style={[styles.canvas, { width: size, height: size }]}>
    <View style={[styles.pauseBar, { left: 1, width: Math.max(2, size * 0.28), height: size, backgroundColor: color }]} />
    <View style={[styles.pauseBar, { right: 1, width: Math.max(2, size * 0.28), height: size, backgroundColor: color }]} />
  </View>;
  if (state === 'stop') return <View style={{ width: size * 0.72, height: size * 0.72, borderRadius: Math.max(1, size * 0.08), backgroundColor: color }} />;
  if (state === 'close') return <View style={[styles.canvas, { width: size, height: size }]}>
    <View style={[styles.closeStroke, { width: size, backgroundColor: color, transform: [{ rotate: '45deg' }] }]} />
    <View style={[styles.closeStroke, { width: size, backgroundColor: color, transform: [{ rotate: '-45deg' }] }]} />
  </View>;
  if (state === 'up' || state === 'down') return <View style={[styles.chevronStroke, {
    width: size * 0.72, height: size * 0.72, borderColor: color,
    transform: [{ rotate: state === 'up' ? '225deg' : '45deg' }],
  }]} />;
  const backwards = state === 'previous';
  const forwards = state === 'next';
  return <View style={[styles.canvas, { width: size + (backwards || forwards ? 4 : 0), height: size }]}>
    {backwards ? <View style={[styles.skipBar, { left: 0, height: size, backgroundColor: color }]} /> : null}
    <View style={[styles.triangle, {
      borderTopWidth: size / 2, borderBottomWidth: size / 2,
      borderLeftWidth: size * 0.78, borderLeftColor: color,
      transform: backwards ? [{ rotate: '180deg' }] : undefined,
    }]} />
    {forwards ? <View style={[styles.skipBar, { right: 0, height: size, backgroundColor: color }]} /> : null}
  </View>;
}

const styles = StyleSheet.create({
  canvas: { alignItems: 'center', justifyContent: 'center' },
  triangle: { width: 0, height: 0, borderTopColor: 'transparent', borderBottomColor: 'transparent' },
  pauseBar: { position: 'absolute', top: 0, borderRadius: 1 },
  skipBar: { position: 'absolute', top: 0, width: 2, borderRadius: 1 },
  chevronStroke: { borderRightWidth: 2, borderBottomWidth: 2, borderRadius: 1 },
  closeStroke: { position: 'absolute', left: 0, top: '50%', height: 2, marginTop: -1, borderRadius: 1 },
});
