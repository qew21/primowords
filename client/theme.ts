import { DynamicColorIOS, Platform, PlatformColor, type ColorValue } from 'react-native';

export const lightPalette = {
  primary: '#0f766e', primaryLight: '#14b8a6', primaryDark: '#115e59', primaryForeground: '#ffffff', primarySoft: '#ccfbf1',
  background: '#f4f7f6', surface: '#ffffff', foreground: '#0f172a', muted: '#f1f5f4', mutedForeground: '#64748b', border: '#e2e8e6', ink: '#0f172a', accent: '#f59e0b',
  knowledgeForeground: '#475569',
  success: '#10b981', successLight: '#d1fae5', warning: '#f59e0b', warningLight: '#fef3c7', error: '#ef4444', errorLight: '#fee2e2', info: '#06b6d4', infoLight: '#cffafe',
  again: '#ef4444', hard: '#f97316', good: '#22c55e', easy: '#3b82f6',
} as const;

export const darkPalette = {
  primary: '#2dd4bf', primaryLight: '#5eead4', primaryDark: '#5eead4', primaryForeground: '#052e2b', primarySoft: '#123a36',
  background: '#0b1214', surface: '#111b1d', foreground: '#e7efee', muted: '#1a282a', mutedForeground: '#94a3a6', border: '#2b3a3c', ink: '#061012', accent: '#fbbf24',
  knowledgeForeground: '#b4c3c4',
  success: '#34d399', successLight: '#12352c', warning: '#fbbf24', warningLight: '#3a2b12', error: '#fb7185', errorLight: '#3a171f', info: '#22d3ee', infoLight: '#12323a',
  again: '#4a2b32', hard: '#493621', good: '#2b4135', easy: '#2d3b4b',
} as const;

export type PaletteName = keyof typeof lightPalette;
export type ThemePalette = Record<PaletteName, string>;

function adaptiveColor(name: PaletteName): ColorValue {
  if (Platform.OS === 'android') return PlatformColor(`@color/primowords_${name.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)}`);
  if (Platform.OS === 'ios') return DynamicColorIOS({ light: lightPalette[name], dark: darkPalette[name] });
  return `var(--primowords-${name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}, ${lightPalette[name]})` as ColorValue;
}

export const colors = {
  primary: adaptiveColor('primary'), primaryLight: adaptiveColor('primaryLight'), primaryDark: adaptiveColor('primaryDark'), primaryForeground: adaptiveColor('primaryForeground'), primarySoft: adaptiveColor('primarySoft'),
  background: adaptiveColor('background'), surface: adaptiveColor('surface'), foreground: adaptiveColor('foreground'), muted: adaptiveColor('muted'), mutedForeground: adaptiveColor('mutedForeground'), border: adaptiveColor('border'), ink: adaptiveColor('ink'), accent: adaptiveColor('accent'),
  success: adaptiveColor('success'), successLight: adaptiveColor('successLight'), warning: adaptiveColor('warning'), warningLight: adaptiveColor('warningLight'), error: adaptiveColor('error'), errorLight: adaptiveColor('errorLight'), info: adaptiveColor('info'), infoLight: adaptiveColor('infoLight'),
  again: adaptiveColor('again'), hard: adaptiveColor('hard'), good: adaptiveColor('good'), easy: adaptiveColor('easy'),
} as const;

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  '2xl': 32,
  '3xl': 48,
} as const;

export const borderRadius = {
  sm: 6,
  md: 10,
  lg: 16,
  xl: 20,
  full: 9999,
} as const;

// Layout rhythm shared by the four top-level tabs.
export const layoutSpacing = {
  group: spacing.sm,
  card: spacing.md,
  section: spacing.xl,
} as const;

export const surfaceRadius = {
  card: borderRadius.lg,
  emphasis: borderRadius.xl,
  sheet: 28,
} as const;

export const shadows = {
  sm: {
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 2,
    elevation: 1,
  },
  md: {
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 4,
    elevation: 2,
  },
  lg: {
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.1,
    shadowRadius: 8,
    elevation: 4,
  },
} as const;

export const typography = {
  sizes: {
    xs: 12,
    sm: 14,
    base: 16,
    lg: 18,
    xl: 20,
    '2xl': 24,
    '3xl': 30,
  },
  weights: {
    normal: '400' as const,
    medium: '500' as const,
    semibold: '600' as const,
    bold: '700' as const,
  },
} as const;

export const createSegmentedControlStyles = (colors: ThemePalette) => ({
  segment: { flexDirection: 'row' as const, padding: 3, borderRadius: borderRadius.md, backgroundColor: colors.muted },
  segmentButton: { minWidth: 48, minHeight: 32, paddingHorizontal: spacing.sm, paddingVertical: 6, justifyContent: 'center' as const, alignItems: 'center' as const, borderRadius: borderRadius.sm },
  segmentButtonActive: { backgroundColor: colors.surface, ...shadows.sm },
  segmentText: { color: colors.mutedForeground, fontSize: typography.sizes.xs, fontWeight: typography.weights.semibold },
  segmentTextActive: { color: colors.foreground },
});

// Animation durations (in ms)
export const animations = {
  fast: 150,
  normal: 250,
  slow: 350,
} as const;
