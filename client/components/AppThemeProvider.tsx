import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { StatusBar } from 'expo-status-bar';
import { useColorScheme } from 'react-native';
import { darkPalette, lightPalette, type ThemePalette } from '../theme';
import {
  applyAppearancePreference,
  applySystemAppearance,
  DEFAULT_APPEARANCE,
  readAppearancePreference,
  saveAppearancePreference,
  type AppearancePreference,
} from '../lib/appearance-preference';

type AppThemeContextValue = {
  appearance: AppearancePreference;
  resolvedAppearance: 'light' | 'dark';
  colors: ThemePalette;
  setAppearance: (preference: AppearancePreference) => Promise<void>;
};

const AppThemeContext = createContext<AppThemeContextValue | null>(null);
applyAppearancePreference(DEFAULT_APPEARANCE);

export function AppThemeProvider({ children }: { children: ReactNode }) {
  const [appearance, setAppearanceState] = useState<AppearancePreference>(DEFAULT_APPEARANCE);
  const systemColorScheme = useColorScheme() ?? 'light';
  const resolvedAppearance = appearance === 'system' ? systemColorScheme : appearance;
  const userSelected = useRef(false);

  useEffect(() => {
    let active = true;
    void readAppearancePreference().then((stored) => {
      if (!active || userSelected.current) return;
      applyAppearancePreference(stored);
      setAppearanceState(stored);
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (appearance === 'system') applySystemAppearance(systemColorScheme);
  }, [appearance, systemColorScheme]);

  const value = useMemo<AppThemeContextValue>(() => ({
    appearance,
    resolvedAppearance,
    colors: resolvedAppearance === 'dark' ? darkPalette : lightPalette,
    setAppearance: async (preference) => {
      userSelected.current = true;
      setAppearanceState(preference);
      await saveAppearancePreference(preference);
    },
  }), [appearance, resolvedAppearance]);

  return <AppThemeContext.Provider value={value}>
    <StatusBar style={resolvedAppearance === 'dark' ? 'light' : 'dark'} translucent backgroundColor="transparent" />
    {children}
  </AppThemeContext.Provider>;
}

export function useAppTheme() {
  const value = useContext(AppThemeContext);
  if (!value) throw new Error('useAppTheme must be used inside AppThemeProvider');
  return value;
}

const styleCache = new WeakMap<object, WeakMap<ThemePalette, unknown>>();

export function useThemeStyles<T>(factory: (palette: ThemePalette) => T): T {
  const { colors } = useAppTheme();
  let palettes = styleCache.get(factory);
  if (!palettes) {
    palettes = new WeakMap();
    styleCache.set(factory, palettes);
  }
  if (!palettes.has(colors)) palettes.set(colors, factory(colors));
  return palettes.get(colors) as T;
}
