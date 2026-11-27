import AsyncStorage from '@react-native-async-storage/async-storage';
import { Appearance, Platform } from 'react-native';
import * as SystemUI from 'expo-system-ui';
import { darkPalette, lightPalette, type PaletteName } from '../theme';

const APPEARANCE_KEY = 'appearancePreference:v1';
export type AppearancePreference = 'light' | 'dark' | 'system';
type ResolvedAppearance = 'light' | 'dark';
export const DEFAULT_APPEARANCE: AppearancePreference = 'light';

function applyWebPalette(preference: ResolvedAppearance, followsSystem = false) {
  if (Platform.OS !== 'web' || typeof document === 'undefined') return;
  const palette = preference === 'dark' ? darkPalette : lightPalette;
  const root = document.documentElement;
  for (const [name, value] of Object.entries(palette) as Array<[PaletteName, string]>) {
    root.style.setProperty(`--primowords-${name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`, value);
  }
  root.style.colorScheme = followsSystem ? 'light dark' : preference;
}

function applyResolvedAppearance(preference: ResolvedAppearance, followsSystem = false) {
  applyWebPalette(preference, followsSystem);
  void SystemUI.setBackgroundColorAsync(preference === 'dark' ? darkPalette.background : lightPalette.background).catch(() => undefined);
}

export function applySystemAppearance(preference: ResolvedAppearance) {
  applyResolvedAppearance(preference, true);
}

export function applyAppearancePreference(preference: AppearancePreference) {
  // RNOH restores the launch-time color mode when clearing an override.
  // Keep the native mode system-controlled so useColorScheme stays live.
  if (Platform.OS !== 'web' && (Platform.OS as string) !== 'harmony') {
    Appearance.setColorScheme(preference === 'system' ? 'auto' : preference);
  }
  applyResolvedAppearance(preference === 'dark' ? 'dark' : 'light', preference === 'system');
}

export async function readAppearancePreference(): Promise<AppearancePreference> {
  const stored = await AsyncStorage.getItem(APPEARANCE_KEY).catch(() => null);
  return stored === 'dark' || stored === 'system' ? stored : DEFAULT_APPEARANCE;
}

export async function saveAppearancePreference(preference: AppearancePreference) {
  applyAppearancePreference(preference);
  await AsyncStorage.setItem(APPEARANCE_KEY, preference);
}
