import { actionFailure } from '../lib/action-message';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useAppTheme, useThemeStyles } from './AppThemeProvider';
import { useAppPreferences } from '../lib/app-preferences';
import { publicClientConfig } from '../lib/public-client-config';
import type { StudyLevel } from '../../shared/preferences';
import { AppLanguageSwitch } from './AppLanguageSwitch';
import { StudyLevelPicker, studyLevelSummary } from './StudyLevelPicker';
import { SessionRenewal } from './SessionRenewal';
import { getNativeSessionExpired } from '../lib/native-session';
import type { ThemePalette } from '../theme';

const initialLevels: StudyLevel[] = ['cet', 'cet6'];

// The same miniature reader appears in both choices. Study adds a flashcard
// and a progress chart. No screenshots, downloaded assets or platform fonts.
function ModePreview({ study }: { study: boolean }) {
  const styles = useThemeStyles(createStyles);
  return <View accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
    style={[styles.preview, !study && styles.readingPreview]}>
    <View style={[styles.reader, study && styles.readerBehind]}>
      <View style={styles.readerTop}>
        <View style={styles.avatar} />
        <View style={styles.speaker} />
        <Ionicons name="volume-medium" size={13} color="#0f766e" />
      </View>
      <View style={styles.line} />
      <View style={[styles.line, { width: '72%' }]} />
      <View style={[styles.line, { width: '86%', backgroundColor: '#b1e8db' }]} />
    </View>
    {study ? <View style={styles.flashcard}>
      <Text allowFontScaling={false} style={styles.letter}>Aa</Text>
      <View style={styles.bars}>{[5, 9, 7, 13, 17].map((height, i) =>
        <View key={i} style={[styles.bar, { height }]} />)}</View>
    </View> : <View style={styles.play}><Ionicons name="play" size={13} color="white" /></View>}
  </View>;
}

export function StudySetup() {
  const { preferences, wordStudyEnabled, locale: accountLocale, saving, updateAppPreferences } = useAppPreferences();
  // Keep every choice local until the user explicitly gets started.
  const [locale, setLocale] = useState(accountLocale);
  const [pickerOpen, setPickerOpen] = useState(false);
  const zh = locale === 'zh';
  const { colors } = useAppTheme();
  const styles = useThemeStyles(createStyles);
  const [study, setStudy] = useState(wordStudyEnabled);
  const [levels, setLevels] = useState<StudyLevel[]>(() =>
    preferences.hasStudyPreferences === false ? initialLevels : preferences.studyLevels ?? preferences.wordLevels);
  const [error, setError] = useState('');
  const insets = useSafeAreaInsets();
  const { width, fontScale } = useWindowDimensions();
  const compact = width < 500;
  const stacked = width / fontScale < 476;
  const levelLabel = zh ? '学习范围' : 'Study levels';
  const startLabel = zh ? '开始使用' : 'Get started';

  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const previous = document.documentElement.lang;
    document.documentElement.lang = zh ? 'zh-CN' : 'en';
    return () => { document.documentElement.lang = previous; };
  }, [zh]);

  async function save() {
    if (saving || pickerOpen) return;
    setError('');
    try {
      await updateAppPreferences({ wordStudyEnabled: study, studyLevels: levels, locale });
    } catch (caught) {
      setError(actionFailure(caught, zh ? '设置未保存，请重试。' : 'Could not save settings. Try again.'));
    }
  }

  return <ScrollView style={styles.screen} contentContainerStyle={[styles.container, {
    paddingTop: insets.top + 24, paddingBottom: insets.bottom + 24,
  }]}>
    <View style={styles.content}>
      <View style={[styles.header, width / fontScale < 355 && styles.headerStacked]}>
        <AppLanguageSwitch prominent locale={locale} disabled={saving} onChange={language => { setLocale(language); setError(''); }} />
        <Text accessibilityRole="header" style={[styles.title, compact && { fontSize: width / fontScale < 380 ? 23 : 25 }]}>{zh ? '想怎么使用？' : 'Choose a mode'}</Text>
      </View>
      <Text style={styles.subtitle}>{zh ? '两种模式都能读剧情、听语音、查单词。' : 'Both modes include stories, audio and a dictionary.'}</Text>
      <View style={[styles.row, stacked && { flexDirection: 'column' }]}>
        {[true, false].map(enabled => {
          const selected = enabled === study;
          const label = enabled ? (zh ? '阅读 + 精听 + 背单词' : 'Read + Listen + Study') : (zh ? '阅读 + 精听' : 'Read + Listen');
          const detail = enabled ? (zh ? '每天学新词、复习旧词，查看学习数据。' : 'Learn words, review flashcards and track progress.')
            : (zh ? '隐藏学习和数据页，有全剧情和四国语音。' : 'All stories and voiceovers in four languages. Study and Stats are hidden.');
          return <Pressable key={String(enabled)} accessibilityRole="radio" accessibilityLabel={label}
            accessibilityHint={detail} aria-checked={selected} accessibilityState={{ checked: selected }} disabled={saving}
            onPress={() => { setStudy(enabled); setError(''); }}
            style={({ pressed }) => [styles.choice, !stacked && { flex: 1 }, selected && styles.selected, pressed && styles.pressed]}>
            <ModePreview study={enabled} />
            <View style={styles.choiceText}>
              <Text style={styles.optionTitle}>{label}</Text>
              <Text style={styles.detail}>{detail}</Text>
            </View>
            <View style={[styles.radio, selected && styles.checked]}>
              {selected && <Ionicons name="checkmark" size={15} color={colors.primaryForeground} />}
            </View>
          </Pressable>;
        })}
      </View>
      {study && <View style={styles.levels}>
        <Pressable accessibilityRole="button" accessibilityLabel={levelLabel}
          accessibilityValue={{ text: studyLevelSummary(levels, locale, levels.length) }}
          accessibilityState={{ disabled: saving, expanded: pickerOpen }} disabled={saving}
          style={({ pressed }) => [styles.levelRow, pressed && styles.pressed]}
          onPress={() => { setPickerOpen(true); setError(''); }}>
          <View style={styles.levelCopy}>
            <Text style={styles.optionTitle}>{levelLabel}</Text>
            <Text style={styles.detail}>{studyLevelSummary(levels, locale, 3)}</Text>
          </View>
          <View style={styles.edit}>
            <Text style={styles.editLabel}>{zh ? '更改' : 'Change'}</Text>
            <Ionicons name="chevron-forward" color={colors.primary} size={17} />
          </View>
        </Pressable>
        {publicClientConfig.localMode && <Text style={styles.detail}>{zh ? '本地演示包仅含初中、高中样例词，可勾选体验。' : 'Select Junior high or Senior high to try the sample words in this demo.'}</Text>}
      </View>}
      {preferences.hasStudyPreferences === undefined && <Text style={[styles.detail, { marginTop: 10 }]}>
        {Platform.OS === 'web'
          ? (zh ? '学习范围和语言随账号同步，单词模式保存在当前浏览器。' : 'Levels and language sync with your account. Vocabulary mode is saved in this browser.')
          : (zh ? '学习范围和语言随账号同步，单词模式保存在当前设备。' : 'Levels and language sync with your account. Vocabulary mode is saved on this device.')}
      </Text>}
      {!!error && (getNativeSessionExpired() ? <SessionRenewal locale={locale} onRenewed={() => setError('')} /> : <Text accessibilityRole="alert" style={styles.error}>
        {error}
      </Text>)}
      <Pressable accessibilityRole="button" accessibilityLabel={startLabel} accessibilityState={{ disabled: saving, busy: saving }}
        disabled={saving} onPress={() => void save()}
        style={({ pressed }) => [styles.start, saving && styles.disabled, pressed && styles.pressed]}>
        {saving ? <ActivityIndicator color={colors.primaryForeground} /> : <>
          <Text style={styles.startLabel}>{startLabel}</Text>
          <Ionicons name="arrow-forward" color={colors.primaryForeground} size={18} />
        </>}
      </Pressable>
      <Text style={styles.footnote}>{zh ? '以后可在「我的」中随时更改。' : 'You can change this anytime in Me.'}</Text>
    </View>
    {pickerOpen && <StudyLevelPicker setup locale={locale} levels={levels} saving={saving}
      onClose={() => setPickerOpen(false)} onConfirm={next => { setLevels(next); setPickerOpen(false); }} />}
  </ScrollView>;
}

const createStyles = (c: ThemePalette) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: c.background },
  container: { flexGrow: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 18 },
  content: { width: '100%', maxWidth: 560 },
  header: { flexDirection: 'row-reverse', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  headerStacked: { flexDirection: 'column', alignItems: 'flex-end' },
  title: { alignSelf: 'flex-start', flexShrink: 1, lineHeight: 42, fontSize: 30, fontWeight: '700', color: c.foreground },
  subtitle: { fontSize: 15, lineHeight: 23, color: c.mutedForeground, marginTop: 8, marginBottom: 24 },
  row: { flexDirection: 'row', gap: 12 },
  choice: { borderWidth: 2, borderRadius: 18, borderColor: c.border, padding: 5, backgroundColor: c.surface },
  selected: { borderColor: c.primary },
  pressed: { opacity: 0.78 },
  preview: { height: 112, borderRadius: 12, backgroundColor: '#d6f3ec', alignItems: 'center', justifyContent: 'center' },
  readingPreview: { backgroundColor: '#e3eafa' },
  reader: { width: 91, height: 66, borderRadius: 9, backgroundColor: '#ffffff', padding: 10, gap: 6, borderWidth: 1, borderColor: '#c3d7e5' },
  readerBehind: { transform: [{ translateX: -13 }, { rotate: '-8deg' }] },
  readerTop: { flexDirection: 'row', gap: 5, alignItems: 'center', marginBottom: 2 },
  avatar: { width: 12, height: 12, borderRadius: 6, backgroundColor: '#ffc776' },
  speaker: { height: 5, width: 32, backgroundColor: '#526881', borderRadius: 3 },
  line: { height: 4, borderRadius: 2, backgroundColor: '#d3dfeb' },
  flashcard: { position: 'absolute', left: '50%', top: 31, width: 56, height: 64, backgroundColor: '#0f766e', borderRadius: 9, alignItems: 'center', justifyContent: 'center', gap: 6, transform: [{ rotate: '8deg' }] },
  letter: { fontSize: 19, fontWeight: '700', color: '#ffffff' },
  bars: { flexDirection: 'row', gap: 3, alignItems: 'flex-end' },
  bar: { width: 4, backgroundColor: '#99f6e4', borderRadius: 2 },
  play: { position: 'absolute', left: '50%', marginLeft: 22, top: 67, width: 26, height: 26, backgroundColor: '#5477c1', borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  choiceText: { paddingHorizontal: 9, paddingVertical: 12, gap: 6 },
  radio: { position: 'absolute', top: 12, right: 12, width: 21, height: 21, borderRadius: 11, backgroundColor: c.surface, borderWidth: 1.5, borderColor: c.mutedForeground, alignItems: 'center', justifyContent: 'center' },
  checked: { backgroundColor: c.primary, borderColor: c.primary },
  optionTitle: { fontSize: 16, lineHeight: 23, fontWeight: '600', color: c.foreground },
  detail: { color: c.mutedForeground, fontSize: 13, lineHeight: 20 },
  levels: { marginTop: 18, gap: 10 },
  levelRow: { flexDirection: 'row', gap: 12, alignItems: 'center', paddingVertical: 14, paddingHorizontal: 16, borderWidth: 1, borderColor: c.border, borderRadius: 16, backgroundColor: c.surface },
  levelCopy: { flex: 1, gap: 3 },
  edit: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  editLabel: { color: c.primary, fontWeight: '600', fontSize: 14 },
  start: { minHeight: 52, flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: c.primary, borderRadius: 14, marginTop: 24 },
  startLabel: { fontSize: 16, fontWeight: '600', color: c.primaryForeground },
  footnote: { marginTop: 12, textAlign: 'center', fontSize: 13, color: c.mutedForeground },
  error: { color: c.error, marginTop: 14 },
  disabled: { opacity: 0.55 },
});
