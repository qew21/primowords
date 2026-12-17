import { useAppPreferences } from '../lib/app-preferences';
import { useThemeStyles } from '../components/AppThemeProvider';
import { useCallback, useState } from 'react';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { type AppLocale } from '../../shared/preferences';
import { useReadingProgress } from '../hooks/useReadingProgress';
import { readPlaybackHistory, type PlaybackHistoryEntry } from '../lib/playback-history';
import { borderRadius, shadows, spacing, typography, type ThemePalette } from '../theme';
import { createQuestOpenRequestId } from '../lib/navigation';
import { useSafeBack } from '../hooks/useSafeBack';

function formatPlayedAt(timestamp: number, locale: AppLocale) {
  return new Intl.DateTimeFormat(locale === 'zh' ? 'zh-CN' : 'en', {
    month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit',
  }).format(new Date(timestamp));
}

export default function HistoryScreen() {
  const styles = useThemeStyles(createStyles);

  const router = useRouter();
  const goBack = useSafeBack();
  const insets = useSafeAreaInsets();
  const { locale } = useAppPreferences();
  const { account } = useReadingProgress();
  const [history, setHistory] = useState<{ owner: string; entries: PlaybackHistoryEntry[] }>();
  const items = history?.owner === account ? history.entries : [];

  useFocusEffect(useCallback(() => {
    if (!account) return;
    let active = true;
    void readPlaybackHistory(account).then(entries => { if (active) setHistory({ owner: account, entries }); });
    return () => { active = false; };
  }, [account]));

  const openEntry = (entry: PlaybackHistoryEntry) => {
    if (entry.kind === 'quest' && entry.questId && entry.itemId) {
      router.push({ pathname: '/quests', params: {
        questId: String(entry.questId), itemId: entry.itemId, section: 'dialogue',
        questVersion: entry.version, openRequestId: createQuestOpenRequestId(),
        audioPositionSeconds: '0', audioFinished: '0', locale,
        returnToHistory: '1', returnToStudy: undefined, characterId: undefined, voiceKind: undefined,
      } });
      return;
    }
    if (entry.kind === 'character' && entry.characterId) {
      router.push({ pathname: '/quests', params: {
        characterId: entry.characterId, voiceIndex: String(entry.voiceIndex ?? 0), locale,
        // Existing local history identifies battle voices through the id prefix.
        voiceKind: entry.voiceKind ?? (entry.id.startsWith('battle:') ? 'battle' : 'character'),
        returnToHistory: '1', returnToStudy: undefined, questId: undefined, itemId: undefined,
      } });
    }
  };

  return (
    <View style={[styles.screen, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
      <View style={styles.header}>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="返回" onPress={goBack} style={styles.backButton}><Text style={styles.backIcon}>‹</Text></TouchableOpacity>
        <Text style={styles.title}>{locale === 'zh' ? '播放历史' : 'Playback history'}</Text>
        <View style={styles.headerSpacer} />
      </View>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <Text style={styles.intro}>{locale === 'zh' ? '仅保存在本机，点击条目可回到上次播放位置。历史记录不提供播放功能。' : 'Stored only on this device. Tap an entry to return to its last position.'}</Text>
        {items.length ? items.map((entry) => (
          <TouchableOpacity key={`${entry.id}:${entry.playedAt}`} onPress={() => openEntry(entry)} activeOpacity={0.78} style={styles.card}>
            <View style={styles.cardTop}>
              <Text style={styles.kind}>{entry.kind === 'quest' ? '任务' : '角色'}</Text>
              <Text style={styles.time}>{formatPlayedAt(entry.playedAt, locale)}</Text>
            </View>
            <Text style={styles.cardTitle} numberOfLines={2}>{entry.title}</Text>
            <Text style={styles.cardSubtitle} numberOfLines={1}>{entry.subtitle}</Text>
            <Text style={styles.openHint}>›</Text>
          </TouchableOpacity>
        )) : <View style={styles.empty}><Text style={styles.emptyTitle}>{locale === 'zh' ? '还没有播放历史' : 'No playback history'}</Text><Text style={styles.emptyText}>{locale === 'zh' ? '播放任务或角色语音后，会在这里留下最近记录。' : 'Recent task and character playback will appear here.'}</Text></View>}
      </ScrollView>
    </View>
  );
}

const createStyles = (colors: ThemePalette) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  header: { height: 58, flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.md, borderBottomWidth: 1, borderBottomColor: colors.border, backgroundColor: colors.surface },
  backButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', borderRadius: borderRadius.full },
  backIcon: { marginTop: -4, color: colors.foreground, fontSize: 36 },
  title: { flex: 1, color: colors.foreground, textAlign: 'center', fontSize: typography.sizes.lg, fontWeight: typography.weights.semibold },
  headerSpacer: { width: 44 },
  content: { padding: spacing.lg, paddingBottom: spacing['3xl'], gap: spacing.md },
  intro: { color: colors.mutedForeground, fontSize: typography.sizes.sm, lineHeight: 22 },
  card: { position: 'relative', padding: spacing.lg, paddingRight: spacing['2xl'], borderRadius: borderRadius.xl, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, ...shadows.sm },
  cardTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  kind: { color: colors.primaryDark, fontSize: typography.sizes.xs, fontWeight: typography.weights.bold },
  time: { color: colors.mutedForeground, fontSize: 11 },
  cardTitle: { marginTop: spacing.sm, color: colors.foreground, fontSize: typography.sizes.base, fontWeight: typography.weights.semibold },
  cardSubtitle: { marginTop: spacing.xs, color: colors.mutedForeground, fontSize: typography.sizes.sm },
  openHint: { position: 'absolute', right: spacing.md, top: '50%', color: colors.mutedForeground, fontSize: typography.sizes.xl },
  empty: { padding: spacing['2xl'], alignItems: 'center', borderRadius: borderRadius.xl, backgroundColor: colors.surface },
  emptyTitle: { color: colors.foreground, fontSize: typography.sizes.base, fontWeight: typography.weights.semibold },
  emptyText: { marginTop: spacing.sm, color: colors.mutedForeground, fontSize: typography.sizes.sm, textAlign: 'center' },
});
