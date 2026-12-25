import { createContext, useContext } from 'react';
import type { saveStudyPreferences, StudyPreferences } from './api';

export type PreferenceUpdate = Parameters<typeof saveStudyPreferences>[0];

export type AppPreferences = {
  preferences: StudyPreferences;
  wordStudyEnabled: boolean;
  needsSetup?: boolean;
  locale: StudyPreferences['locale'];
  saving: boolean;
  updateAppPreferences: (change: PreferenceUpdate) => Promise<void>;
};

export const AppPreferenceContext = createContext<AppPreferences | null>(null);

export function useOptionalAppPreferences() {
  return useContext(AppPreferenceContext);
}

export function useAppPreferences() {
  const preferences = useOptionalAppPreferences();
  if (!preferences) throw new Error('Account preferences must be loaded before opening this screen.');
  return preferences;
}

export function isStudyRoute(name: string) {
  return ['main', 'lookup', 'stats', 'study-review', 'study-cloze', 'vocabulary'].includes(name);
}
