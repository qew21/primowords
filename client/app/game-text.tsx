import { useAppPreferences } from '../lib/app-preferences';
import { useMemo, useState } from 'react';
import { Alert, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { parseSavedSentenceSource } from '../../shared/saved-sentences';
import { GameSettingTextReaderPanel } from '../components/GameSettingTextReaderPanel';
import { useSafeBack } from '../hooks/useSafeBack';
import { useThemeStyles } from '../components/AppThemeProvider';
import { saveReaderLanguagePreference, type ReaderLanguageMode } from '../lib/reader-language';
import { spacing, type ThemePalette } from '../theme';

// 收藏列表 Stack → 原文 Stack。标题栏与系统返回都弹出原文，恢复已有收藏列表。
export default function GameTextScreen() {
  const english = useAppPreferences().locale === 'en';
  const { sourceKey } = useLocalSearchParams<{ sourceKey?: string }>();
  const source = useMemo(() => typeof sourceKey === 'string' ? parseSavedSentenceSource('gameText', sourceKey) : null, [sourceKey]);
  const goBack = useSafeBack(undefined, '/saved-sentences');
  const insets = useSafeAreaInsets();
  const styles = useThemeStyles(createStyles);
  // The saved fragment is English; open its actual language to locate it.
  // Explicit subsequent choices are shared with the other readers.
  const [language, setLanguage] = useState<Exclude<ReaderLanguageMode, 'none' | 'ko'>>('en');
  const chooseLanguage = (next: Exclude<ReaderLanguageMode, 'none' | 'ko'>) => {
    void saveReaderLanguagePreference(next).then(() => setLanguage(next)).catch((caught) => Alert.alert(english ? 'Could not save language' : '语言保存失败', caught instanceof Error ? caught.message : english ? 'Try again.' : '请重试。'));
  };
  return <View style={[styles.screen, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
    {source?.kind === 'gameText' ? <GameSettingTextReaderPanel header={<></>} entryId={source.entryId} category={source.category} language={language} onLanguageChange={chooseLanguage} japaneseEnabled={false} initialSelection={source} backLabel={english ? 'Back to saved sentences' : '返回收藏列表'} onBack={goBack} /> : <View style={styles.error}>
      <Text style={styles.message}>{english ? 'Invalid passage link. Open it again from your saved sentences.' : '收藏片段的来源编号无效，请返回收藏列表重新打开。'}</Text>
      <TouchableOpacity onPress={goBack}><Text style={styles.link}>{english ? 'Back to saved sentences' : '返回收藏列表'}</Text></TouchableOpacity>
    </View>}
  </View>;
}

const createStyles = (colors: ThemePalette) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  error: { flex: 1, padding: spacing.xl, alignItems: 'center', justifyContent: 'center', gap: spacing.lg },
  message: { color: colors.foreground, lineHeight: 24, textAlign: 'center' },
  link: { color: colors.primaryDark, fontWeight: '600' },
});
