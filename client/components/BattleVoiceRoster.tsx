import { useAppPreferences } from '../lib/app-preferences';
import { ReaderControlIcon } from './ReaderControlIcon';
import { ActivityIndicator, FlatList, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useThemeStyles, useAppTheme } from './AppThemeProvider';
import { useBattleVoiceCatalog } from '../hooks/useBattleVoiceCatalog';
import { borderRadius, shadows, spacing, surfaceRadius, typography, type ThemePalette } from '../theme';

export function BattleVoiceRoster({ header, onBack, onSelect, japaneseEnabled }: {
  header: React.ReactElement;
  onBack: () => void;
  onSelect: (characterId: string) => void;
  japaneseEnabled: boolean;
}) {
  const styles = useThemeStyles(createStyles);
  const { colors } = useAppTheme();
  const english = useAppPreferences().locale === 'en';
  const { catalog: characters, error: loadError } = useBattleVoiceCatalog();

  return <FlatList
    data={characters}
    keyExtractor={(item) => item.id}
    contentContainerStyle={styles.content}
    ListHeaderComponent={<>
      {header}
      <View style={styles.heading}>
        <View style={styles.headingTop}>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel={english ? 'Back to game archive' : '返回游戏设定'} onPress={onBack} style={styles.backButton}>
            <ReaderControlIcon kind="back" size={22} color={colors.foreground} />
          </TouchableOpacity>
          <View style={styles.headingCopy}>
            <Text style={styles.title}>{japaneseEnabled ? '战斗语音' : 'Battle Voices'}</Text>
            <Text style={styles.subtitle}>{japaneseEnabled ? '戦闘ボイス' : '战斗语音'}{characters ? ` · ${characters.length} ${english ? 'characters' : '位角色'}` : ''}</Text>
          </View>
        </View>
        <Text style={styles.description}>{english ? 'Choose a character to read battle voice lines. Audio playback requires an internet connection.' : '选择角色查看战斗中的攻击、技能和受击台词。播放音频需要联网。'}</Text>
      </View>
    </>}
    renderItem={({ item }) => (
      <TouchableOpacity accessibilityRole="button" onPress={() => onSelect(item.id)} activeOpacity={0.84} style={styles.row}>
        <View style={styles.avatar}><Text style={styles.avatarText}>{(japaneseEnabled ? item.name.zh : item.name.en).slice(0, 1)}</Text></View>
        <View style={styles.rowCopy}>
          <Text numberOfLines={1} style={styles.primary}>{japaneseEnabled ? item.name.zh : item.name.en}</Text>
          <Text numberOfLines={1} style={styles.secondary}>{japaneseEnabled ? item.name.ja || '日本語名称未収録' : item.name.zh}</Text>
        </View>
        <View style={styles.rowEnd}>
          <Text style={styles.count}>{item.lines.length} {english ? 'lines' : '条'}</Text>
        </View>
      </TouchableOpacity>
    )}
    ListEmptyComponent={<View style={styles.empty}>
      {characters || loadError
        ? <Text style={styles.emptyTitle}>{loadError || (english ? 'Battle voices unavailable' : '战斗语音文本暂不可用')}</Text>
        : <ActivityIndicator accessibilityLabel={english ? 'Loading battle voices' : '正在加载战斗语音目录'} color={colors.primary} />}
    </View>}
    showsVerticalScrollIndicator={false}
    style={{ backgroundColor: colors.background }}
  />;
}

const createStyles = (colors: ThemePalette) => StyleSheet.create({
  content: { padding: spacing.md, paddingBottom: spacing.xl, gap: spacing.sm },
  heading: { paddingHorizontal: spacing.xs, paddingTop: spacing.md, paddingBottom: spacing.sm, gap: spacing.sm },
  headingTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  backButton: { width: 38, height: 38, alignItems: 'center', justifyContent: 'center', borderRadius: borderRadius.full, backgroundColor: colors.muted },
  headingCopy: { flex: 1, gap: 2 },
  title: { color: colors.foreground, fontSize: typography.sizes.lg, fontWeight: typography.weights.bold },
  subtitle: { color: colors.mutedForeground, fontSize: typography.sizes.xs },
  description: { color: colors.mutedForeground, fontSize: typography.sizes.sm, lineHeight: 20 },
  row: { minHeight: 72, flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderRadius: surfaceRadius.card, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, ...shadows.sm },
  avatar: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center', borderRadius: surfaceRadius.card, backgroundColor: colors.primarySoft },
  avatarText: { color: colors.primaryDark, fontSize: typography.sizes.base, fontWeight: typography.weights.bold },
  rowCopy: { flex: 1, gap: 3 },
  primary: { color: colors.foreground, fontSize: typography.sizes.base, fontWeight: typography.weights.semibold },
  secondary: { color: colors.mutedForeground, fontSize: typography.sizes.xs },
  rowEnd: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  count: { color: colors.primaryDark, fontSize: typography.sizes.xs, fontWeight: typography.weights.semibold },
  chevron: { color: colors.mutedForeground, fontSize: 22 },
  empty: { minHeight: 180, alignItems: 'center', justifyContent: 'center', gap: spacing.sm, padding: spacing.lg },
  emptyTitle: { color: colors.foreground, fontSize: typography.sizes.base, fontWeight: typography.weights.semibold },
  emptyCopy: { color: colors.mutedForeground, fontSize: typography.sizes.sm, textAlign: 'center' },
});
