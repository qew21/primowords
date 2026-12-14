import { useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useAppTheme, useThemeStyles } from './AppThemeProvider';
import { useAppPreferences } from '../lib/app-preferences';
import { publicClientConfig } from '../lib/public-client-config';
import { WORD_LEVEL_LABELS, WORD_LEVELS, type WordLevel } from '../../shared/preferences';
import type { ThemePalette } from '../theme';

const initialLevels: WordLevel[] = ['cet', 'cet6'];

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
  const { locale, saving, updateAppPreferences } = useAppPreferences();
  const zh = locale === 'zh';
  const { colors } = useAppTheme();
  const styles = useThemeStyles(createStyles);
  const [study, setStudy] = useState(true);
  const [levels, setLevels] = useState<WordLevel[]>(initialLevels);
  const [error, setError] = useState('');
  const insets = useSafeAreaInsets();
  const { width, fontScale } = useWindowDimensions();
  const compact = width < 500;
  const stacked = width / fontScale < 345;
  const invalid = study && !levels.length;
  async function save() {
    if (saving || invalid) return;
    setError('');
    try {
      await updateAppPreferences({ wordStudyEnabled: study, studyLevels: study ? levels : initialLevels, locale });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    }
  }

  return <ScrollView style={styles.screen} contentContainerStyle={[styles.container, {
    paddingTop: insets.top + 24, paddingBottom: insets.bottom + 24,
  }]}>
    <View style={styles.content}>
      <Text accessibilityRole="header" style={[styles.title, compact && { fontSize: 25 }]}>{zh ? '想怎么使用？' : 'How would you like to start?'}</Text>
      <Text style={styles.subtitle}>{zh ? '两种模式都能读剧情、听语音、查单词。' : 'Both modes include stories, voice lines and a dictionary.'}</Text>
      <View style={[styles.row, stacked && { flexDirection: 'column' }]}>
        {[true, false].map(enabled => {
          const selected = enabled === study;
          const label = enabled ? (zh ? '阅读 + 背单词' : 'Read & study') : (zh ? '专注阅读' : 'Reading only');
          const detail = enabled ? (zh ? '每天学新词、复习旧词，查看学习数据。' : 'Learn words, review flashcards and track progress.')
            : (zh ? '隐藏学习和数据页，只保留游戏和我的。' : 'Keep Game and Me. Hide Study and Stats.');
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
        <View style={styles.heading}>
          <Text style={styles.optionTitle}>{zh ? '单词级别' : 'Word levels'}</Text>
          <Text style={styles.detail}>{zh ? '可多选' : 'Select one or more'}</Text>
        </View>
        <View style={styles.chips}>
          {WORD_LEVELS.map((level, index) => {
            const checked = levels.includes(level);
            const twoColumns = stacked || (!zh && compact);
            const flexBasis = twoColumns ? '46%' : compact ? (index % 4 === 3 ? '28%' : '19%') : '21%';
            return <Pressable key={level} accessibilityRole="checkbox" accessibilityLabel={WORD_LEVEL_LABELS[level][locale]} aria-checked={checked} accessibilityState={{ checked }} disabled={saving}
              style={({ pressed }) => [styles.chip, { flexBasis }, checked && styles.activeChip, pressed && styles.pressed]}
              onPress={() => {
                setError('');
                setLevels(previous => WORD_LEVELS.filter(item => item === level ? !previous.includes(item) : previous.includes(item)));
              }}>
              {checked && <Ionicons name="checkmark" color={colors.primaryDark} size={14} />}
              <Text style={[styles.chipText, checked && styles.checkedText]}>{zh && compact && level === 'coca_20000' ? 'COCA 2万' : WORD_LEVEL_LABELS[level][locale]}</Text>
            </Pressable>;
          })}
        </View>
        {publicClientConfig.localMode && <Text style={styles.detail}>{zh ? '本地演示包仅含初中、高中样例词，可勾选体验。' : 'Select Junior high or Senior high to try the sample cards in this demo.'}</Text>}
      </View>}
      {(error || invalid) ? <Text accessibilityRole="alert" style={styles.error}>{error || (zh ? '请至少选择一个单词级别。' : 'Select at least one level.')}</Text> : null}
      <Pressable accessibilityRole="button" accessibilityState={{ disabled: saving || invalid, busy: saving }}
        disabled={saving || invalid} onPress={() => void save()}
        style={({ pressed }) => [styles.start, (invalid || saving) && styles.disabled, pressed && styles.pressed]}>
        {saving ? <ActivityIndicator color={colors.primaryForeground} /> : <>
          <Text style={styles.startLabel}>{zh ? '开始使用' : 'Get started'}</Text>
          <Ionicons name="arrow-forward" color={colors.primaryForeground} size={18} />
        </>}
      </Pressable>
      <Text style={styles.footnote}>{zh ? '以后可在「我的」中随时更改。' : 'You can change this anytime in Me.'}</Text>
    </View>
  </ScrollView>;
}

const createStyles = (c: ThemePalette) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: c.background },
  container: { flexGrow: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 18 },
  content: { width: '100%', maxWidth: 560 },
  title: { fontSize: 30, fontWeight: '700', color: c.foreground },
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
  levels: { marginTop: 24, gap: 12 },
  heading: { flexDirection: 'row', gap: 10, alignItems: 'center' },
  chips: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  chip: { minHeight: 44, flexGrow: 1, paddingHorizontal: 3, paddingVertical: 4, backgroundColor: c.surface, borderRadius: 12, borderColor: c.border, borderWidth: 1, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 2 },
  activeChip: { backgroundColor: c.primarySoft, borderColor: c.primary },
  chipText: { color: c.foreground, fontSize: 14, flexShrink: 1, textAlign: 'center' },
  checkedText: { fontWeight: '600', color: c.primaryDark },
  start: { minHeight: 52, flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: c.primary, borderRadius: 14, marginTop: 24 },
  startLabel: { fontSize: 16, fontWeight: '600', color: c.primaryForeground },
  footnote: { marginTop: 12, textAlign: 'center', fontSize: 13, color: c.mutedForeground },
  error: { color: c.error, marginTop: 14 },
  disabled: { opacity: 0.55 },
});
