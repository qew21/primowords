import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useFocusEffect, useRouter } from 'expo-router';
import { ActivityIndicator, Platform, RefreshControl, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { confirmAction } from '../lib/confirm-action';
import { recordAppLog } from '../lib/app-logger';
import Feather from '@expo/vector-icons/Feather';
import { useThemeStyles, useAppTheme } from './AppThemeProvider';
import { useAppPreferences } from '../lib/app-preferences';
import { refreshStudyStats } from '../lib/stats-refresh';
import { formatLocalDateKey } from '../lib/date-key';
import { discardFailedStudyReviews, retryFailedStudyReviews, subscribeStudySyncStatus, type StudySyncStatus } from '../lib/study-sync-queue';
import { blendStatColor, formatStudyDuration as formatDuration, getCalendarWeeks, getRangeStats, getTrendBars, hasStudy, localDate, parseStatsData, shortDate as formatShortDate, shiftDate, type DailyStat, type StatsData, type StatsRange, type TrendMetric } from '../lib/stats-presentation';
import { spacing, borderRadius, surfaceRadius, typography, createSegmentedControlStyles, type ThemePalette } from '../theme';

const RATINGS = [['again', '重来', 'Again'], ['hard', '困难', 'Hard'], ['good', '良好', 'Good'], ['easy', '简单', 'Easy']] as const;

function useStatsLocale() {
  const { locale } = useAppPreferences();
  const zh = locale === 'zh';
  const region = zh ? 'zh-CN' : 'en-US';
  return {
    locale, zh, region,
    shortDate: (date: string) => formatShortDate(date, locale),
    formatStudyDuration: (seconds: number) => formatDuration(seconds, locale),
    number: (value: number) => value.toLocaleString(region),
  };
}

function LearningTrend({ dailyStats, today }: { dailyStats: DailyStat[]; today: string }) {
  const { zh, number, shortDate, formatStudyDuration } = useStatsLocale();
  const styles = useThemeStyles(createStyles);
  const { colors } = useAppTheme();
  const [range, setRange] = useState<StatsRange>(30);
  const [metric, setMetric] = useState<TrendMetric>('durationSecs');
  const stats = useMemo(() => getRangeStats(dailyStats, today, range), [dailyStats, today, range]);
  const bars = getTrendBars(stats.days, metric, range);
  const maximum = Math.max(...bars.map((bar) => bar.value));
  const scale = metric === 'durationSecs' ? Math.max(60, Math.ceil(maximum / 60) * 60) : Math.max(1, maximum);
  const axis = (value: number) => metric === 'durationSecs' ? `${Math.round(value / 60)}${zh ? '分' : 'm'}` : `${number(Math.round(value))}`;
  const empty = maximum === 0;
  const metricLabel = metric === 'durationSecs' ? (zh ? '学习时长' : 'study time') : (zh ? '卡片学习量' : 'card attempts');
  const intervalLabel = range === 90 ? (zh ? '每7天汇总' : 'Weekly') : (zh ? '每日记录' : 'Daily');
  const chartDescription = bars.map(bar => {
    const end = bar.end !== bar.start ? `${zh ? '至' : ' to '}${shortDate(bar.end)}` : '';
    const value = metric === 'durationSecs' ? formatStudyDuration(bar.value) : `${bar.value}${zh ? '次' : ''}`;
    return `${shortDate(bar.start)}${end}, ${value}`;
  }).join(zh ? '，' : '. ');
  return <View style={styles.section}>
    <View style={styles.sectionHeading}>
      <Text style={styles.sectionTitle}>{zh ? '学习走势' : 'Study trends'}</Text>
      <View style={styles.segment}>
        {([7, 30, 90] as const).map((days) => <TouchableOpacity key={days} accessibilityRole={(Platform.OS as string) === 'harmony' ? 'button' : 'tab'} accessibilityLabel={zh ? `查看近${days}天学习走势` : `Study trends over the last ${days} days`} accessibilityState={{ selected: range === days }} onPress={() => setRange(days)} style={[styles.segmentButton, range === days && styles.segmentButtonActive]}>
          <Text style={[styles.segmentText, range === days && styles.segmentTextActive]}>{days}{zh ? '天' : 'd'}</Text>
        </TouchableOpacity>)}
      </View>
    </View>
    <View style={[styles.panel, styles.trendPanel]}>
      <View style={styles.trendMetrics}>
        {([{ key: 'durationSecs', label: zh ? '学习时长' : 'Study time', value: formatStudyDuration(stats.duration) }, { key: 'cardsStudied', label: zh ? '卡片学习量' : 'Card attempts', value: zh ? `${number(stats.cards)} 次` : number(stats.cards) }] as const).map((item) => <TouchableOpacity key={item.key} accessibilityRole="button" accessibilityState={{ selected: metric === item.key }} accessibilityLabel={zh ? `${item.label}，${item.value}，查看趋势` : `${item.label}, ${item.value}. Show trend`} onPress={() => setMetric(item.key)} style={[styles.trendMetric, metric === item.key && styles.trendMetricSelected]}>
          <Text style={[styles.smallLabel, metric === item.key && styles.primaryText]}>{item.label}</Text>
          <Text style={[styles.trendValue, metric === item.key && styles.primaryText]}>{item.value}</Text>
        </TouchableOpacity>)}
      </View>
      <View style={styles.rangeMeta}><Text style={styles.caption}>{shortDate(stats.start)} — {shortDate(stats.end)}</Text><Text style={styles.caption}>{stats.studyDays} / {range} {zh ? '天有学习' : 'days active'}</Text></View>
      <View style={styles.chart} accessible accessibilityLabel={zh
        ? `近${range}天${metricLabel}柱状图，${intervalLabel}。${chartDescription}`
        : `${intervalLabel} ${metricLabel} over the last ${range} days. ${chartDescription}`}>
        <View style={styles.yAxis}><Text style={styles.axisText}>{axis(scale)}</Text><Text style={styles.axisText}>0</Text></View>
        <View style={styles.plot}>
          <View style={styles.gridLineTop} /><View style={styles.gridLineMiddle} /><View style={styles.gridLineBottom} />
          <View style={styles.bars}>{bars.map((bar) => <View key={bar.start} style={styles.barSlot}><View style={[styles.bar, { height: bar.value > 0 ? Math.max(3, bar.value / scale * 88) : 0, backgroundColor: bar.end === today ? colors.primary : blendStatColor(colors.surface, colors.primary, 0.55) }]} /></View>)}</View>
          {empty ? <View style={styles.chartEmpty}><Text style={styles.caption}>{zh ? `这段时间还没有${metricLabel}记录` : `No ${metricLabel} recorded in this period.`}</Text></View> : null}
        </View>
      </View>
      <View style={styles.xAxis}><Text style={styles.axisText}>{shortDate(stats.start)}</Text><Text style={styles.axisText}>{intervalLabel}</Text><Text style={styles.axisText}>{shortDate(stats.end)}</Text></View>
      <Text style={styles.chartNote}>{metric === 'durationSecs'
        ? (zh ? '包含卡片学习、任务阅读与语音学习时长' : 'Includes time spent on cards, reading quests and listening to dialogue.')
        : zh ? `新学 ${number(stats.newCards)} 次 · 复习 ${number(stats.reviewCards)} 次，重复练习计入次数`
          : `New ${number(stats.newCards)} · Reviewed ${number(stats.reviewCards)}. Repeat attempts count.`}</Text>
    </View>
  </View>;
}

function LearningCalendar({ dailyStats, today }: { dailyStats: DailyStat[]; today: string }) {
  const { zh, number, shortDate, formatStudyDuration } = useStatsLocale();
  const styles = useThemeStyles(createStyles);
  const { colors } = useAppTheme();
  const statsMap = useMemo(() => new Map(dailyStats.map((item) => [item.date, item])), [dailyStats]);
  const coverageStart = shiftDate(today, -89);
  const months = [...new Set(getRangeStats(dailyStats, today, 90).days.map((item) => item.date.slice(0, 7)))].reverse();
  const [monthIndex, setMonthIndex] = useState(0);
  const [selectedDate, setSelectedDate] = useState(today);
  const index = Math.min(monthIndex, months.length - 1);
  const month = months[index];
  const weeks = getCalendarWeeks(month);
  const monthDays = weeks.flat().filter((day): day is NonNullable<typeof day> => day !== null && day.date >= coverageStart && day.date <= today);
  const chosen = monthDays.find((day) => day.date === selectedDate)?.date ?? monthDays[monthDays.length - 1]!.date;
  const stat = statsMap.get(chosen);
  const maxDuration = Math.max(1, ...dailyStats.filter((item) => item.date >= coverageStart && item.date <= today).map((item) => item.durationSecs));
  const [year, monthNumber] = month.split('-');
  const intensity = (item: DailyStat | undefined) => item && hasStudy(item) ? 0.18 + 0.72 * item.durationSecs / maxDuration : 0;
  return <View style={styles.section}>
    <View style={styles.sectionHeading}><Text style={styles.sectionTitle}>{zh ? '学习日历' : 'Study calendar'}</Text><Text style={styles.caption}>{zh ? '近90天' : 'Last 90 days'}</Text></View>
    <View style={styles.panel}>
      <View style={styles.monthHeader}>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel={zh ? '查看上个月' : 'Previous month'} disabled={index >= months.length - 1} onPress={() => setMonthIndex(index + 1)} style={[styles.iconButton, index >= months.length - 1 && styles.disabled]}><Feather name="chevron-left" size={20} color={colors.foreground} /></TouchableOpacity>
        <Text style={styles.monthTitle}>{zh ? `${year}年${Number(monthNumber)}月` : localDate(chosen).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}</Text>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel={zh ? '查看下个月' : 'Next month'} disabled={index === 0} onPress={() => setMonthIndex(index - 1)} style={[styles.iconButton, index === 0 && styles.disabled]}><Feather name="chevron-right" size={20} color={colors.foreground} /></TouchableOpacity>
      </View>
      <View style={styles.weekRow}>{(zh ? ['一', '二', '三', '四', '五', '六', '日'] : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']).map((label) => <Text key={label} style={styles.weekday}>{label}</Text>)}</View>
      <View style={styles.calendarGrid}>{weeks.map((week, i) => <View key={i} style={styles.weekRow}>{week.map((day, j) => {
        if (!day) return <View key={`empty-${j}`} style={styles.emptyDay} />;
        const item = statsMap.get(day.date);
        const shade = intensity(item);
        const unavailable = day.date < coverageStart || day.date > today;
        const selected = day.date === chosen;
        return <TouchableOpacity key={day.date} accessibilityRole="button" accessibilityLabel={zh
          ? `${shortDate(day.date)}${day.date === today ? '，今天' : ''}，${unavailable ? '不在记录范围内' : `${formatStudyDuration(item?.durationSecs ?? 0)}，学习${item?.cardsStudied ?? 0}次`}`
          : `${shortDate(day.date)}${day.date === today ? ', today' : ''}, ${unavailable ? 'outside the date range' : `${formatStudyDuration(item?.durationSecs ?? 0)}, card attempts ${item?.cardsStudied ?? 0}`}`} accessibilityState={{ selected, disabled: unavailable }} disabled={unavailable} onPress={() => setSelectedDate(day.date)} activeOpacity={0.8} style={[styles.day, { backgroundColor: shade ? blendStatColor(colors.surface, colors.primary, shade) : colors.muted }, selected && styles.daySelected, unavailable && styles.disabled]}>
          <Text style={[styles.dayText, shade > 0.55 && { color: colors.primaryForeground }, selected && styles.dayTextSelected]}>{day.day}</Text>
          {day.date === today ? <View style={[styles.todayDot, shade > 0.55 && { backgroundColor: colors.primaryForeground }]} /> : null}
        </TouchableOpacity>;
      })}</View>)}</View>
      <View style={styles.legend}><Text style={styles.caption}>{zh ? '学习时长' : 'Study time'}</Text><View style={styles.legendScale}><Text style={styles.caption}>{zh ? '少' : 'Less'}</Text>{[0, 0.18, 0.42, 0.66, 0.9].map((amount) => <View key={amount} style={[styles.legendBox, { backgroundColor: amount ? blendStatColor(colors.surface, colors.primary, amount) : colors.muted }]} />)}<Text style={styles.caption}>{zh ? '多' : 'More'}</Text></View></View>
      <View style={styles.dayDetail}>
        <View style={styles.sectionHeading}><Text style={styles.dayDetailTitle}>{shortDate(chosen)}{chosen === today ? (zh ? ' · 今天' : ' · Today') : ''}</Text><Text style={styles.caption}>{zh ? `${number(stat?.cardsStudied ?? 0)} 次学习` : `Card attempts ${number(stat?.cardsStudied ?? 0)}`}</Text></View>
        <View style={styles.dayMetrics}>{[[formatStudyDuration(stat?.durationSecs ?? 0), zh ? '学习时长' : 'Study time'], [number(stat?.newCards ?? 0), zh ? '新学' : 'New'], [number(stat?.reviewCards ?? 0), zh ? '复习' : 'Reviewed']].map(([value, label]) => <View key={label} style={styles.dayMetric}><Text style={styles.dayValue}>{value}</Text><Text style={styles.smallLabel}>{label}</Text></View>)}</View>
        {!stat || !hasStudy(stat) ? <Text style={styles.caption}>{zh ? '这一天没有学习记录' : 'No activity on this day'}</Text> : null}
      </View>
      <Text style={styles.calendarFootnote}>{zh ? `可查看${shortDate(coverageStart)}起的记录 · 点击日期查看明细` : `Records from ${shortDate(coverageStart)}. Select a day for details.`}</Text>
    </View>
  </View>;
}

function ReviewInsights({ insights }: { insights: StatsData['insights'] }) {
  const { zh, number, shortDate } = useStatsLocale();
  const styles = useThemeStyles(createStyles);
  const { colors } = useAppTheme();
  const [expanded, setExpanded] = useState(false);
  const ratingColors = { again: colors.error, hard: colors.warning, good: colors.primary, easy: colors.info };
  const words = insights.recentDifficultWords;
  return <View style={styles.section}>
    <View style={styles.sectionHeading}><Text style={styles.sectionTitle}>{zh ? '答题反馈' : 'Card ratings'}</Text><Text style={styles.caption}>{zh ? `近90天 · ${number(insights.trackedReviews)} 次评分` : `90 days · ${number(insights.trackedReviews)} ${insights.trackedReviews === 1 ? 'rating' : 'ratings'}`}</Text></View>
    <View style={styles.panel}>
      {insights.trackedReviews > 0 ? <>
        <View style={styles.sectionHeading}><Text style={styles.cardTitle}>{zh ? '评分分布' : 'Rating breakdown'}</Text>{insights.accuracy.overall !== null ? <Text style={styles.recallRate}>{zh ? '无需重来' : 'Recall'} {insights.accuracy.overall}%</Text> : null}</View>
        <View style={styles.ratingTrack}>{RATINGS.map(([key]) => insights.difficulty[key] > 0 ? <View key={key} style={{ flex: insights.difficulty[key], backgroundColor: ratingColors[key] }} /> : null)}</View>
        <View style={styles.ratingLegend}>{RATINGS.map(([key, label, english]) => <View key={key} style={styles.ratingItem}><View style={styles.ratingLabel}><View style={[styles.dot, { backgroundColor: ratingColors[key] }]} /><Text style={styles.smallLabel}>{zh ? label : english}</Text></View><Text style={styles.ratingValue}>{number(insights.difficulty[key])}</Text></View>)}</View>
        <Text style={styles.chartNote}>{zh ? '“无需重来”为困难、良好、简单评分所占比例' : 'Recall is the share of ratings marked Hard, Good or Easy.'}</Text>
      </> : <View style={styles.quietEmpty}><Feather name="bar-chart-2" size={24} color={colors.mutedForeground} /><Text style={styles.cardTitle}>{zh ? '还没有卡片评分记录' : 'No ratings yet'}</Text><Text style={styles.caption}>{zh ? '完成卡片练习后，这里会呈现评分分布' : 'Your rating breakdown will appear after you practice.'}</Text></View>}
      {words.length > 0 ? <View style={styles.difficultSection}>
        <View style={styles.sectionHeading}><Text style={styles.cardTitle}>{zh ? '最近易错词' : 'Recent difficult words'}</Text><Text style={styles.caption}>{words.length}{zh ? ' 个' : ''}</Text></View>
        {(expanded ? words : words.slice(0, 5)).map((word) => <View key={word.word.toLocaleLowerCase()} style={styles.wordRow}><View style={styles.wordCopy}><Text style={styles.word}>{word.word}</Text><Text style={styles.caption}>{zh ? '最近练习' : 'Last practiced'} {shortDate(formatLocalDateKey(new Date(word.lastReviewed)))}</Text></View><View style={styles.wordCounts}>{word.againCount > 0 ? <Text style={styles.errorBadge}>{zh ? '重来' : 'Again'} {word.againCount}</Text> : null}{word.hardCount > 0 ? <Text style={styles.hardBadge}>{zh ? '困难' : 'Hard'} {word.hardCount}</Text> : null}</View></View>)}
        {words.length > 5 ? <TouchableOpacity accessibilityRole="button" accessibilityState={{ expanded }} onPress={() => setExpanded(!expanded)} style={styles.expandButton}><Text style={styles.linkText}>{expanded ? (zh ? '收起易错词' : 'Show less') : (zh ? `查看全部 ${words.length} 个易错词` : `Show all ${words.length} words`)}</Text><Feather name={expanded ? 'chevron-up' : 'chevron-down'} size={16} color={colors.primaryDark} /></TouchableOpacity> : null}
      </View> : null}
    </View>
  </View>;
}

interface StatsPanelProps { onClose?: () => void; onStudy?: () => void; onChangeDeck?: () => void; mode?: 'page' | 'modal' }

export function StatsPanel({ onClose, onStudy, onChangeDeck, mode = 'page' }: StatsPanelProps) {
  const { zh, locale, region, number, shortDate, formatStudyDuration } = useStatsLocale();
  const styles = useThemeStyles(createStyles);
  const { colors } = useAppTheme();
  const [data, setData] = useState<StatsData | null>(null);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState<'focus' | 'button' | 'pull' | null>(null);
  const [stale, setStale] = useState(false);
  const [uploadPending, setUploadPending] = useState(false);
  const [retryLater, setRetryLater] = useState(false);
  const [syncAction, setSyncAction] = useState(false);
  const [activityRecovery, setActivityRecovery] = useState(false);
  const router = useRouter();
  const [syncStatus, setSyncStatus] = useState<StudySyncStatus>({ pendingCount: 0, failedCount: 0, authRequired: false, lastSuccessfulSyncAt: null });
  const request = useRef(0);
  const activeLoad = useRef<Promise<void> | null>(null);
  const loadStats = useCallback((source: 'focus' | 'button' | 'pull' = 'focus') => {
    if (activeLoad.current) return activeLoad.current;
    const id = ++request.current;
    setRefreshing(source);
    setRetryLater(false);
    const work = (async () => {
      let snapshotTime: string | null = null;
      try {
        const result = await refreshStudyStats<unknown>({
          manual: source !== 'focus',
          onData: value => {
            if (request.current !== id) return;
            setData(parseStatsData(value, locale));
            setUpdatedAt(snapshotTime);
            snapshotTime = null;
            setStale(false);
            setLoading(false);
          },
          onUpdatedAt: value => { snapshotTime = value; },
          onSyncError: value => { if (request.current === id) setUploadPending(value !== null); },
        });
        if (request.current !== id) return;
        setSyncStatus(result.syncStatus);
        setActivityRecovery(result.activityRecovery);
      } catch (caught) {
        if (request.current === id) {
          recordAppLog('warn', ['[statistics] load', caught]);
          setStale(true);
        }
      } finally {
        if (request.current === id) { setLoading(false); setRefreshing(null); }
      }
    })().finally(() => { if (activeLoad.current === work) activeLoad.current = null; });
    activeLoad.current = work;
    return work;
  }, [locale]);
  useEffect(() => {
    const unsubscribe = subscribeStudySyncStatus(setSyncStatus);
    return unsubscribe;
  }, []);
  useFocusEffect(useCallback(() => {
    void loadStats();
    return () => { request.current += 1; activeLoad.current = null; };
  }, [loadStats]));
  const retrySync = async () => {
    setSyncAction(true);
    setRetryLater(false);
    try { await retryFailedStudyReviews(); await loadStats('button'); }
    catch (caught) {
      recordAppLog('warn', ['[statistics] retry', caught]);
      setRetryLater(true);
    }
    finally { setSyncAction(false); }
  };
  const discardSync = () => confirmAction(!zh, zh ? `丢弃这 ${syncStatus.failedCount} 条记录？` : `Discard these records (${syncStatus.failedCount})?`,
    zh ? '这些学习记录将无法恢复，也不会再同步。' : 'These study records cannot be recovered or synced later.',
    zh ? '丢弃' : 'Discard', () => {
      setSyncAction(true);
      setRetryLater(false);
      void discardFailedStudyReviews().then(setSyncStatus).catch(caught => {
        recordAppLog('warn', ['[statistics] discard', caught]);
        setRetryLater(true);
      }).finally(() => setSyncAction(false));
    });
  const needsRecovery = syncStatus.recoveryRequired || activityRecovery;
  const busy = refreshing !== null || syncAction;
  const syncLabel = busy ? (zh ? '更新中' : 'Updating…')
    : uploadPending || syncStatus.pendingCount > 0 ? (zh ? '待同步' : 'Sync pending')
    : zh ? '刷新' : 'Refresh';
  const signIn = <TouchableOpacity accessibilityRole="button" style={styles.syncButton} onPress={() => router.push('/login')}>
    <Text style={styles.linkText}>{zh ? '登录原账号同步' : 'Sign in to the original account to sync'}</Text>
  </TouchableOpacity>;
  const today = data?.insights.today;
  const progress = today && today.dailyNewGoal > 0 ? Math.min(100, today.newCards / today.dailyNewGoal * 100) : null;
  return <View style={[styles.screen, mode === 'modal' && styles.modalSurface]}>
    {mode === 'page' && onClose && <View style={styles.backRow}>
      <TouchableOpacity accessibilityRole="button" accessibilityLabel={zh ? '返回' : 'Go back'} onPress={onClose} style={styles.iconButton}>
        <Feather name="chevron-left" size={24} color={colors.foreground} />
      </TouchableOpacity>
      <Text style={styles.pageTitle}>{zh ? '学习数据' : 'Study stats'}</Text>
    </View>}
    {mode === 'modal' && onClose ? <View style={styles.modalToolbar}><TouchableOpacity accessibilityRole="button" accessibilityLabel={zh ? '关闭学习数据' : 'Close statistics'} onPress={onClose} style={styles.iconButton}><Feather name="x" size={22} color={colors.foreground} /></TouchableOpacity></View> : null}
    {loading ? <View style={styles.centerState}><ActivityIndicator color={colors.primary} /><Text style={styles.smallLabel}>{zh ? '正在读取学习数据…' : 'Loading statistics…'}</Text></View> : !data ? <View style={styles.centerState}>
      <Feather name="bar-chart-2" size={30} color={colors.mutedForeground} />
      <Text style={styles.stateMessage}>{zh ? '暂时无法查看学习数据，请稍后重试。' : 'Statistics are unavailable. Try again later.'}</Text>
      {syncStatus.authRequired ? signIn : null}
      <TouchableOpacity accessibilityRole="button" disabled={busy} onPress={() => void loadStats('button')} style={styles.primaryButton}>
        <Text style={styles.primaryButtonText}>{busy ? (zh ? '正在重试…' : 'Retrying…') : (zh ? '重新加载' : 'Reload')}</Text>
      </TouchableOpacity>
    </View> : <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false} refreshControl={<RefreshControl refreshing={refreshing === 'pull'} onRefresh={() => { if (!syncAction) void loadStats('pull'); }} colors={[colors.primary]} tintColor={colors.primary} />}>
      <View style={styles.pageHeader}>
        {(!onClose || mode === 'modal') && <Text style={styles.pageTitle}>{zh ? '学习数据' : 'Study stats'}</Text>}
        <View style={styles.headerMeta}>
          <View style={styles.dateCopy}>
            <Text style={styles.smallLabel}>{shortDate(data.insights.today.date)} · {localDate(data.insights.today.date).toLocaleDateString(region, { weekday: 'short' })}</Text>
            {updatedAt || stale ? <Text style={styles.caption}>
              {stale ? (zh ? '上次数据' : 'Last available data') : (zh ? '数据更新于' : 'Last updated')}
              {updatedAt ? ' ' + new Date(updatedAt).toLocaleString(region, { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''}
            </Text> : null}
          </View>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel={zh ? '刷新学习数据' : 'Refresh statistics'} disabled={busy} onPress={() => void loadStats('button')} style={styles.syncButton}>
            {busy ? <ActivityIndicator size="small" color={colors.primary} /> : <Feather name="refresh-cw" size={14} color={colors.primaryDark} />}
            <Text style={styles.linkText}>{syncLabel}</Text>
          </TouchableOpacity>
        </View>
        {needsRecovery ? <Text style={styles.smallLabel}>{zh ? '旧记录保存在本机，请联系支持确认归属并恢复。' : 'Contact support to recover older records saved on this device.'}</Text>
        : syncStatus.authRequired ? signIn : syncStatus.failedCount > 0 ? <View style={styles.syncActions}>
          <Text style={styles.smallLabel}>{zh ? `${syncStatus.failedCount} 条记录待同步` : `${syncStatus.failedCount} pending`}</Text>
          <TouchableOpacity accessibilityRole="button" disabled={busy} style={styles.syncButton} onPress={() => void retrySync()}>
            <Text style={styles.linkText}>{zh ? '重试同步' : 'Retry sync'}</Text>
          </TouchableOpacity>
          <TouchableOpacity accessibilityRole="button" disabled={busy} style={styles.syncButton} onPress={discardSync}>
            <Text style={styles.smallLabel}>{zh ? '丢弃记录' : 'Discard records'}</Text>
          </TouchableOpacity>
        </View> : null}
        {retryLater ? <Text style={styles.smallLabel}>{zh ? '请稍后重试。' : 'Please try again later.'}</Text> : null}
      </View>
      <View style={styles.todayCard}>
        <View style={styles.sectionHeading}><Text style={styles.todayTitle}>{zh ? '今日学习' : 'Today'}</Text><View style={styles.streak}><Feather name="zap" size={13} color={colors.primaryDark} /><Text style={styles.streakText}>{zh ? `连续 ${data.summary.streak} 天` : `${data.summary.streak}-day streak`}</Text></View></View>
        <View style={styles.todayMetrics}><View style={styles.todayMain}><Text style={styles.todayValue}>{formatStudyDuration(data.insights.today.durationSecs)}</Text><Text style={styles.smallLabel}>{zh ? '学习时长' : 'Study time'}</Text></View><View style={styles.todaySide}><View><Text style={styles.todayCount}>{number(data.insights.today.newCards)}</Text><Text style={styles.smallLabel}>{zh ? '新学' : 'New'}</Text></View><View><Text style={styles.todayCount}>{number(data.insights.today.reviewCards)}</Text><Text style={styles.smallLabel}>{zh ? '复习' : 'Reviewed'}</Text></View></View></View>
        {progress !== null ? <View style={styles.goal}><View style={styles.sectionHeading}><Text style={styles.goalLabel}>{progress >= 100 ? (zh ? '今日新卡目标已完成' : 'Daily goal met') : (zh ? '今日新卡目标' : 'Daily goal for new cards')}</Text><Text style={styles.goalCount}>{number(data.insights.today.newCards)} / {number(data.insights.today.dailyNewGoal)}</Text></View><View accessibilityRole="progressbar" accessibilityLabel={zh ? '今日新卡目标' : 'Daily goal for new cards'} accessibilityValue={{ min: 0, max: data.insights.today.dailyNewGoal, now: Math.min(data.insights.today.newCards, data.insights.today.dailyNewGoal) }} style={styles.goalTrack}><View style={[styles.goalFill, { width: `${progress}%` }]} /></View></View> : null}
        {!hasStudy(data.insights.today) && onStudy ? <TouchableOpacity accessibilityRole="button" onPress={onStudy} style={styles.startButton}><Text style={styles.linkText}>{zh ? '开始今天的学习' : 'Start studying'}</Text><Feather name="arrow-right" size={16} color={colors.primaryDark} /></TouchableOpacity> : null}
      </View>
      <LearningTrend dailyStats={data.dailyStats} today={data.insights.today.date} />
      <LearningCalendar dailyStats={data.dailyStats} today={data.insights.today.date} />
      <ReviewInsights insights={data.insights} />
      {data.achievements.length > 0 ? <View style={styles.section}><View style={styles.sectionHeading}><Text style={styles.sectionTitle}>{zh ? '学习成就' : 'Achievements'}</Text><Text style={styles.caption}>{data.achievements.length}{zh ? ' 项' : ''}</Text></View><View style={styles.panel}>{data.achievements.map((item) => <View key={item.id} style={styles.achievement}><View style={styles.achievementIcon}><Feather name="award" size={20} color={colors.primaryDark} /></View><View style={styles.achievementCopy}><Text style={styles.cardTitle}>{item.title}</Text><Text style={styles.caption}>{item.description}</Text><Text style={styles.achievementDate}>{new Date(item.unlockedAt).toLocaleDateString(region)}</Text></View></View>)}</View></View> : null}
      {onChangeDeck ? <TouchableOpacity accessibilityRole="button" onPress={onChangeDeck} style={styles.expandButton}><Text style={styles.linkText}>{zh ? '切换牌组' : 'Switch decks'}</Text></TouchableOpacity> : null}
      <Text style={styles.pageFootnote}>{zh
        ? '学习量按卡片练习次数统计，重复练习会计入。走势与日历展示近90天内的学习记录。'
        : 'Card attempts include repeated practice. Trends and the calendar show the last 90 days.'}</Text>
    </ScrollView>}
  </View>;
}

const createStyles = (colors: ThemePalette) => StyleSheet.create({
  ...createSegmentedControlStyles(colors),
  screen: { flex: 1, backgroundColor: colors.background },
  modalSurface: { borderRadius: surfaceRadius.sheet, overflow: 'hidden' },
  backRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md, paddingTop: spacing.sm, maxWidth: 680, width: '100%', alignSelf: 'center' },
  modalToolbar: { padding: spacing.md, alignItems: 'flex-end' },
  content: { padding: spacing.lg, paddingBottom: spacing.xl, gap: spacing.lg, maxWidth: 680, width: '100%', alignSelf: 'center' },
  pageHeader: { gap: spacing.xs },
  pageTitle: { color: colors.foreground, fontSize: typography.sizes['2xl'], fontWeight: '700' },
  headerMeta: { flexWrap: 'wrap', flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing.md },
  dateCopy: { flex: 1, gap: 2 },
  syncButton: { flexDirection: 'row', alignItems: 'center', gap: 5, minHeight: 44, minWidth: 44, alignSelf: 'flex-start' },
  syncActions: { flexWrap: 'wrap', flexDirection: 'row', columnGap: spacing.xl, alignItems: 'center' },
  todayCard: { padding: spacing.md + 2, borderRadius: surfaceRadius.emphasis, backgroundColor: colors.primarySoft, borderWidth: 1, borderColor: blendStatColor(colors.primarySoft, colors.primary, 0.22), gap: spacing.md },
  todayTitle: { color: colors.primaryDark, fontSize: typography.sizes.sm, fontWeight: '600' },
  streak: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: spacing.sm, paddingVertical: 5, borderRadius: borderRadius.full, backgroundColor: colors.surface },
  streakText: { color: colors.primaryDark, fontSize: 11, fontWeight: '600' },
  todayMetrics: { flexDirection: 'row', alignItems: 'flex-end', flexWrap: 'wrap', gap: spacing.md },
  todayMain: { flex: 1, minWidth: 130, gap: 3 },
  todayValue: { color: colors.primaryDark, fontSize: typography.sizes['3xl'], fontWeight: '700', fontVariant: ['tabular-nums'] },
  todaySide: { flexDirection: 'row', gap: spacing.xl, paddingBottom: 3 },
  todayCount: { color: colors.foreground, fontSize: typography.sizes.xl, fontWeight: '600', marginBottom: 5, fontVariant: ['tabular-nums'] },
  goal: { gap: spacing.sm, paddingTop: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: blendStatColor(colors.primarySoft, colors.primary, 0.25) },
  goalLabel: { color: colors.primaryDark, fontSize: typography.sizes.xs },
  goalCount: { color: colors.primaryDark, fontSize: typography.sizes.xs, fontWeight: '600' },
  goalTrack: { height: 5, borderRadius: borderRadius.full, backgroundColor: colors.surface, overflow: 'hidden' },
  goalFill: { height: '100%', backgroundColor: colors.primary, borderRadius: borderRadius.full },
  startButton: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, alignSelf: 'flex-start', minHeight: 36 },
  section: { gap: spacing.sm },
  sectionHeading: { flexWrap: 'wrap', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  sectionTitle: { color: colors.foreground, fontSize: typography.sizes.lg, fontWeight: '700' },
  panel: { padding: spacing.lg, borderRadius: surfaceRadius.emphasis, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  smallLabel: { color: colors.mutedForeground, fontSize: typography.sizes.xs, lineHeight: 18 },
  caption: { color: colors.mutedForeground, fontSize: 11, lineHeight: 17 },
  cardTitle: { color: colors.foreground, fontSize: typography.sizes.sm, fontWeight: '600', lineHeight: 21 },
  primaryText: { color: colors.primaryDark },
  trendMetrics: { flexDirection: 'row', gap: spacing.sm },
  trendPanel: { padding: spacing.md },
  trendMetric: { flex: 1, minWidth: 0, gap: 5, padding: spacing.sm, borderWidth: 1, borderColor: colors.border, borderRadius: borderRadius.md },
  trendMetricSelected: { backgroundColor: colors.primarySoft, borderColor: colors.primary },
  trendValue: { color: colors.foreground, fontSize: typography.sizes.lg, fontWeight: '700', fontVariant: ['tabular-nums'] },
  rangeMeta: { flexWrap: 'wrap', marginTop: spacing.md, marginBottom: spacing.md, flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm },
  chart: { height: 88, flexDirection: 'row', gap: spacing.sm },
  yAxis: { width: 30, justifyContent: 'space-between', paddingBottom: 0 },
  axisText: { color: colors.mutedForeground, fontSize: 9, lineHeight: 14 },
  plot: { flex: 1 },
  gridLineTop: { position: 'absolute', top: 0, width: '100%', borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
  gridLineMiddle: { position: 'absolute', top: '50%', width: '100%', borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
  gridLineBottom: { position: 'absolute', bottom: 0, width: '100%', borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
  bars: { flex: 1, flexDirection: 'row', alignItems: 'flex-end', gap: 3, paddingHorizontal: 2 },
  barSlot: { flex: 1, alignItems: 'center', justifyContent: 'flex-end', height: '100%' },
  bar: { width: '100%', maxWidth: 22, borderTopLeftRadius: 3, borderTopRightRadius: 3 },
  chartEmpty: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center' },
  xAxis: { flexDirection: 'row', justifyContent: 'space-between', marginLeft: 38, marginTop: spacing.sm },
  chartNote: { color: colors.mutedForeground, fontSize: 10, lineHeight: 16, marginTop: spacing.md },
  monthHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing.md },
  monthTitle: { color: colors.foreground, fontSize: typography.sizes.base, fontWeight: '600' },
  iconButton: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center', borderRadius: borderRadius.full, backgroundColor: colors.muted },
  disabled: { opacity: 0.3 },
  weekRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 4 },
  weekday: { flex: 1, textAlign: 'center', color: colors.mutedForeground, fontSize: 11, paddingBottom: spacing.sm },
  calendarGrid: { gap: 5 },
  day: { flex: 1, aspectRatio: 1, borderRadius: borderRadius.sm, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: 'transparent' },
  emptyDay: { flex: 1, aspectRatio: 1 },
  daySelected: { borderColor: colors.primary },
  dayText: { color: colors.foreground, fontSize: typography.sizes.sm, fontVariant: ['tabular-nums'] },
  dayTextSelected: { fontWeight: '700' },
  todayDot: { position: 'absolute', bottom: 3, width: 4, height: 4, borderRadius: 2, backgroundColor: colors.primary },
  legend: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: spacing.md, gap: spacing.sm },
  legendScale: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  legendBox: { width: 11, height: 11, borderRadius: 3 },
  dayDetail: { backgroundColor: colors.muted, borderRadius: borderRadius.md, padding: spacing.md, marginTop: spacing.lg, gap: spacing.md },
  dayDetailTitle: { color: colors.foreground, fontSize: typography.sizes.xs, fontWeight: '600' },
  dayMetrics: { flexDirection: 'row', gap: spacing.sm },
  dayMetric: { flex: 1, gap: 5 },
  dayValue: { color: colors.foreground, fontSize: typography.sizes.sm, fontWeight: '600' },
  calendarFootnote: { marginTop: spacing.md, color: colors.mutedForeground, fontSize: 10, lineHeight: 16 },
  recallRate: { color: colors.primaryDark, fontSize: 11, fontWeight: '600' },
  ratingTrack: { flexDirection: 'row', height: 10, gap: 2, overflow: 'hidden', borderRadius: borderRadius.full, marginVertical: spacing.lg },
  ratingLegend: { flexDirection: 'row', gap: spacing.sm },
  ratingItem: { flex: 1, gap: 6 },
  ratingLabel: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  ratingValue: { color: colors.foreground, fontSize: typography.sizes.lg, fontWeight: '600' },
  difficultSection: { marginTop: spacing.lg, paddingTop: spacing.lg, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, gap: spacing.sm },
  wordRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md, paddingVertical: spacing.sm },
  wordCopy: { flex: 1, gap: 3 },
  word: { color: colors.foreground, fontSize: typography.sizes.sm, fontWeight: '600' },
  wordCounts: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 4, maxWidth: '48%' },
  errorBadge: { paddingHorizontal: 6, paddingVertical: 3, overflow: 'hidden', borderRadius: borderRadius.sm, backgroundColor: colors.errorLight, color: colors.error, fontSize: 10 },
  hardBadge: { paddingHorizontal: 6, paddingVertical: 3, overflow: 'hidden', borderRadius: borderRadius.sm, backgroundColor: colors.warningLight, color: colors.warning, fontSize: 10 },
  expandButton: { minHeight: 40, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.xs, marginTop: spacing.sm },
  linkText: { color: colors.primaryDark, fontSize: typography.sizes.xs, fontWeight: '600' },
  achievement: { flexDirection: 'row', gap: spacing.md, paddingVertical: spacing.sm },
  achievementIcon: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primarySoft, borderRadius: borderRadius.md },
  achievementCopy: { flex: 1, gap: 4 },
  achievementDate: { color: colors.mutedForeground, fontSize: 10, marginTop: 3 },
  pageFootnote: { color: colors.mutedForeground, textAlign: 'center', fontSize: 10, lineHeight: 17 },
  centerState: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.md, padding: spacing.xl },
  stateMessage: { color: colors.mutedForeground, fontSize: typography.sizes.sm, textAlign: 'center', lineHeight: 22 },
  primaryButton: { paddingHorizontal: spacing.xl, paddingVertical: spacing.md, borderRadius: borderRadius.full, backgroundColor: colors.primary },
  primaryButtonText: { color: colors.primaryForeground, fontSize: typography.sizes.sm, fontWeight: '600' },
  quietEmpty: { minHeight: 100, alignItems: 'center', justifyContent: 'center', gap: spacing.sm },
});
