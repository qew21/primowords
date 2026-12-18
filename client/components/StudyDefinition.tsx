import { actionFailure } from '../lib/action-message';
import { useEffect, useState } from 'react';
import { StyleSheet, Text, type StyleProp, type TextStyle } from 'react-native';
import { useThemeStyles } from './AppThemeProvider';
import { lookupStudyDefinitions } from '../lib/study-definitions';
import { getCachedOxfordDefinitionsEnabled, getOxfordDefinitionsEnabled, subscribeOxfordDefinitionsEnabled } from '../lib/study-preferences';
import { typography, type ThemePalette } from '../theme';

/** Mount only after revealing the answer; key by study visit to reset on every card. */
export function StudyDefinition({ word, textStyle }: { word: string; textStyle?: StyleProp<TextStyle> }) {
  const definitions = lookupStudyDefinitions(word);
  const styles = useThemeStyles(createStyles);
  const [useOxfordDefinitions, setUseOxfordDefinitions] = useState<boolean | null>(getCachedOxfordDefinitionsEnabled());
  const [preferenceError, setPreferenceError] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    const unsubscribe = subscribeOxfordDefinitionsEnabled((enabled) => {
      setUseOxfordDefinitions(enabled);
      setPreferenceError(null);
    });
    void getOxfordDefinitionsEnabled().then((enabled) => {
      if (!active) return;
      setUseOxfordDefinitions(enabled);
      setPreferenceError(null);
    }).catch((caught: unknown) => {
      if (active) setPreferenceError(actionFailure(caught, '牛津释义设置读取失败，请到“我的”重试。'));
    });
    return () => { active = false; unsubscribe(); };
  }, []);
  if (!definitions) return null;
  if (useOxfordDefinitions === null) return preferenceError ? <Text style={[styles.definition, textStyle]}>{preferenceError}</Text> : null;
  const definition = useOxfordDefinitions && definitions.detailed !== null
    ? definitions.detailed + definitions.synonymSuffix
    : definitions.brief;
  return <Text selectable style={[styles.definition, textStyle]}>{definition}</Text>;
}

const createStyles = (colors: ThemePalette) => StyleSheet.create({
  definition: { fontSize: typography.sizes.base, lineHeight: 25, color: colors.foreground },
});
