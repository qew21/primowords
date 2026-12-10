import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useFocusEffect, useRouter } from 'expo-router';
import { ActivityIndicator, Alert, Platform, RefreshControl, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import { useThemeStyles, useAppTheme } from './AppThemeProvider';
import { refreshStudyStats } from '../lib/stats-refresh';
import { formatLocalDateKey } from '../lib/date-key';
import { discardFailedStudyReviews, retryFailedStudyReviews, subscribeStudySyncStatus, type StudySyncStatus } from '../lib/study-sync-queue';
import { blendStatColor, formatStudyDuration, getCalendarWeeks, getRangeStats, getTrendBars, hasStudy, localDate, parseStatsData, shortDate, shiftDate, type DailyStat, type StatsData, type StatsRange, type TrendMetric } from '../lib/stats-presentation';
import { spacing, borderRadius, surfaceRadius, typography, createSegmentedControlStyles, type ThemePalette } from '../theme';

const number = (value: number) => value.toLocaleString('zh-CN');
const RATINGS = [['again', '重来'], ['hard', '困难'], ['good', '良好'], ['easy', '简单']] as const;

function LearningTrend({ dailyStats, today }: { dailyStats: DailyStat[]; today: string }) {
  const styles = useThemeStyles(createStyles);
  const { colors } = useAppTheme();
  const [range, setRange] = useState<StatsRange>(30);
  const [metric, setMetric] = useState<TrendMetric>('durationSecs');
  const stats = useMemo(() => getRangeStats(dailyStats, today, range), [dailyStats, today, range]);
  const bars = getTrendBars(stats.days, metric, range);
  const maximum = Math.max(...bars.map((bar) => bar.value));
  const scale = metric === 'durationSecs' ? Math.max(60, Math.ceil(maximum / 60) * 60) : Math.max(1, maximum);
  const axis = (value: number) => metric === 'durationSecs' ? `${Math.round(value / 60)}分` : `${number(Math.round(value))}`;
  const empty = maximum === 0;
  return <View style={styles.section}>
    <View style={styles.sectionHeading}>
      <Text style={styles.sectionTitle}>学习走势</Text>
      <View style={styles.segment}>
        {([7, 30, 90] as const).map((days) => <TouchableOpacity key={days} accessibilityRole={(Platform.OS as string) === 'harmony' ? 'button' : 'tab'} accessibilityLabel={`查看近${days}天学习走势`} accessibilityState={{ selected: range === days }} onPress={() => setRange(days)} style={[styles.segmentButton, range === days && styles.segmentButtonActive]}>
          <Text style={[styles.segmentText, range === days && styles.segmentTextActive]}>{days}天</Text>
        </TouchableOpacity>)}
      </View>
    </View>
    <View style={[styles.panel, styles.trendPanel]}>
      <View style={styles.trendMetrics}>
        {([{ key: 'durationSecs', label: '学习时长', value: formatStudyDuration(stats.duration) }, { key: 'cardsStudied', label: '卡片学习量', value: `${number(stats.cards)} 次` }] as const).map((item) => <TouchableOpacity key={item.key} accessibilityRole="button" accessibilityState={{ selected: metric === item.key }} accessibilityLabel={`${item.label}，${item.value}，查看趋势`} onPress={() => setMetric(item.key)} style={[styles.trendMetric, metric === item.key && styles.trendMetricSelected]}>
          <Text style={[styles.smallLabel, metric === item.key && styles.primaryText]}>{item.label}</Text>
          <Text style={[styles.trendValue, metric === item.key && styles.primaryText]}>{item.value}</Text>
        </TouchableOpacity>)}
      </View>
      <View style={styles.rangeMeta}><Text style={styles.caption}>{shortDate(stats.start)} — {shortDate(stats.end)}</Text><Text style={styles.caption}>{stats.studyDays} / {range} 天有学习</Text></View>
      <View style={styles.chart} accessible accessibilityLabel={`近${range}天${metric === 'durationSecs' ? '学习时长' : '卡片学习量'}柱状图，${range === 90 ? '每7天汇总' : '按天展示'}。${bars.map((bar) => `${shortDate(bar.start)}${bar.end !== bar.start ? `至${shortDate(bar.end)}` : ''}：${metric === 'durationSecs' ? formatStudyDuration(bar.value) : `${bar.value}次`}`).join('；')}`}>
        <View style={styles.yAxis}><Text style={styles.axisText}>{axis(scale)}</Text><Text style={styles.axisText}>0</Text></View>
        <View style={styles.plot}>
          <View style={styles.gridLineTop} /><View style={styles.gridLineMiddle} /><View style={styles.gridLineBottom} />
          <View style={styles.bars}>{bars.map((bar) => <View key={bar.start} style={styles.barSlot}><View style={[styles.bar, { height: bar.value > 0 ? Math.max(3, bar.value / scale * 88) : 0, backgroundColor: bar.end === today ? colors.primary : blendStatColor(colors.surface, colors.primary, 0.55) }]} /></View>)}</View>
          {empty ? <View style={styles.chartEmpty}><Text style={styles.caption}>这段时间还没有{metric === 'durationSecs' ? '学习时长' : '卡片学习'}记录</Text></View> : null}
        </View>
      </View>
      <View style={styles.xAxis}><Text style={styles.axisText}>{shortDate(stats.start)}</Text><Text style={styles.axisText}>{range === 90 ? '每7天汇总' : '每日记录'}</Text><Text style={styles.axisText}>{shortDate(stats.end)}</Text></View>
      <Text style={styles.chartNote}>{metric === 'durationSecs' ? '包含卡片学习、任务阅读与语音学习时长' : `新学 ${number(stats.newCards)} 次 · 复习 ${number(stats.reviewCards)} 次，重复练习计入次数`}</Text>
    </View>
  </View>;
}

function LearningCalendar({ dailyStats, today }: { dailyStats: DailyStat[]; today: string }) {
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
    <View style={styles.sectionHeading}><Text style={styles.sectionTitle}>学习日历</Text><Text style={styles.caption}>近90天</Text></View>
    <View style={styles.panel}>
      <View style={styles.monthHeader}>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="查看上个月" disabled={index >= months.length - 1} onPress={() => setMonthIndex(index + 1)} style={[styles.iconButton, index >= months.length - 1 && styles.disabled]}><Feather name="chevron-left" size={20} color={colors.foreground} /></TouchableOpacity>
        <Text style={styles.monthTitle}>{year}年{Number(monthNumber)}月</Text>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="查看下个月" disabled={index === 0} onPress={() => setMonthIndex(index - 1)} style={[styles.iconButton, index === 0 && styles.disabled]}><Feather name="chevron-right" size={20} color={colors.foreground} /></TouchableOpacity>
      </View>
      <View style={styles.weekRow}>{['一', '二', '三', '四', '五', '六', '日'].map((label) => <Text key={label} style={styles.weekday}>{label}</Text>)}</View>
      <View style={styles.calendarGrid}>{weeks.map((week, i) => <View key={i} style={styles.weekRow}>{week.map((day, j) => {
        if (!day) return <View key={`empty-${j}`} style={styles.emptyDay} />;
        const item = statsMap.get(day.date);
        const shade = intensity(item);
        const unavailable = day.date < coverageStart || day.date > today;
        const selected = day.date === chosen;
        return <TouchableOpacity key={day.date} accessibilityRole="button" accessibilityLabel={`${shortDate(day.date)}${day.date === today ? '，今天' : ''}，${unavailable ? '不在记录范围内' : `${formatStudyDuration(item?.durationSecs ?? 0)}，学习${item?.cardsStudied ?? 0}次`}`} accessibilityState={{ selected, disabled: unavailable }} disabled={unavailable} onPress={() => setSelectedDate(day.date)} activeOpacity={0.8} style={[styles.day, { backgroundColor: shade ? blendStatColor(colors.surface, colors.primary, shade) : colors.muted }, selected && styles.daySelected, unavailable && styles.disabled]}>
          <Text style={[styles.dayText, shade > 0.55 && { color: colors.primaryForeground }, selected && styles.dayTextSelected]}>{day.day}</Text>
          {day.date === today ? <View style={[styles.todayDot, shade > 0.55 && { backgroundColor: colors.primaryForeground }]} /> : null}
        </TouchableOpacity>;
      })}</View>)}</View>
      <View style={styles.legend}><Text style={styles.caption}>学习时长</Text><View style={styles.legendScale}><Text style={styles.caption}>少</Text>{[0, 0.18, 0.42, 0.66, 0.9].map((amount) => <View key={amount} style={[styles.legendBox, { backgroundColor: amount ? blendStatColor(colors.surface, colors.primary, amount) : colors.muted }]} />)}<Text style={styles.caption}>多</Text></View></View>
      <View style={styles.dayDetail}>
        <View style={styles.sectionHeading}><Text style={styles.dayDetailTitle}>{shortDate(chosen)}{chosen === today ? ' · 今天' : ''}</Text><Text style={styles.caption}>{number(stat?.cardsStudied ?? 0)} 次学习</Text></View>
        <View style={styles.dayMetrics}>{[[formatStudyDuration(stat?.durationSecs ?? 0), '学习时长'], [number(stat?.newCards ?? 0), '新学'], [number(stat?.reviewCards ?? 0), '复习']].map(([value, label]) => <View key={label} style={styles.dayMetric}><Text style={styles.dayValue}>{value}</Text><Text style={styles.smallLabel}>{label}</Text></View>)}</View>
        {!stat || !hasStudy(stat) ? <Text style={styles.caption}>这一天没有学习记录</Text> : null}
      </View>
      <Text style={styles.calendarFootnote}>可查看{shortDate(coverageStart)}起的记录 · 点击日期查看明细</Text>
    </View>
  </View>;
}

function ReviewInsights({ insights }: { insights: StatsData['insights'] }) {
  const styles = useThemeStyles(createStyles);
  const { colors } = useAppTheme();
  const [expanded, setExpanded] = useState(false);
  const ratingColors = { again: colors.error, hard: colors.warning, good: colors.primary, easy: colors.info };
  const words = insights.recentDifficultWords;
  return <View style={styles.section}>
    <View style={styles.sectionHeading}><Text style={styles.sectionTitle}>答题反馈</Text><Text style={styles.caption}>近90天 · {number(insights.trackedReviews)} 次评分</Text></View>
    <View style={styles.panel}>
      {insights.trackedReviews > 0 ? <>
        <View style={styles.sectionHeading}><Text style={styles.cardTitle}>评分分布</Text>{insights.accuracy.overall !== null ? <Text style={styles.recallRate}>无需重来 {insights.accuracy.overall}%</Text> : null}</View>
        <View style={styles.ratingTrack}>{RATINGS.map(([key]) => insights.difficulty[key] > 0 ? <View key={key} style={{ flex: insights.difficulty[key], backgroundColor: ratingColors[key] }} /> : null)}</View>
        <View style={styles.ratingLegend}>{RATINGS.map(([key, label]) => <View key={key} style={styles.ratingItem}><View style={styles.ratingLabel}><View style={[styles.dot, { backgroundColor: ratingColors[key] }]} /><Text style={styles.smallLabel}>{label}</Text></View><Text style={styles.ratingValue}>{number(insights.difficulty[key])}</Text></View>)}</View>
        <Text style={styles.chartNote}>“无需重来”为困难、良好、简单评分所占比例</Text>
      </> : <View style={styles.quietEmpty}><Feather name="bar-chart-2" size={24} color={colors.mutedForeground} /><Text style={styles.cardTitle}>还没有卡片评分记录</Text><Text style={styles.caption}>完成卡片练习后，这里会呈现评分分布</Text></View>}
      {words.length > 0 ? <View style={styles.difficultSection}>
        <View style={styles.sectionHeading}><Text style={styles.cardTitle}>最近易错词</Text><Text style={styles.caption}>{words.length} 个</Text></View>
        {(expanded ? words : words.slice(0, 5)).map((word) => <View key={word.word.toLocaleLowerCase()} style={styles.wordRow}><View style={styles.wordCopy}><Text style={styles.word}>{word.word}</Text><Text style={styles.caption}>最近练习 {shortDate(formatLocalDateKey(new Date(word.lastReviewed)))}</Text></View><View style={styles.wordCounts}>{word.againCount > 0 ? <Text style={styles.errorBadge}>重来 {word.againCount}</Text> : null}{word.hardCount > 0 ? <Text style={styles.hardBadge}>困难 {word.hardCount}</Text> : null}</View></View>)}
        {words.length > 5 ? <TouchableOpacity accessibilityRole="button" accessibilityState={{ expanded }} onPress={() => setExpanded(!expanded)} style={styles.expandButton}><Text style={styles.linkText}>{expanded ? '收起易错词' : `查看全部 ${words.length} 个易错词`}</Text><Feather name={expanded ? 'chevron-up' : 'chevron-down'} size={16} color={colors.primaryDark} /></TouchableOpacity> : null}
      </View> : null}
    </View>
  </View>;
}

interface StatsPanelProps { onClose?: () => void; onStudy?: () => void; onChangeDeck?: () => void; mode?: 'page' | 'modal' }

export function StatsPanel({ onClose, onStudy, onChangeDeck, mode = 'page' }: StatsPanelProps) {
  const styles = useThemeStyles(createStyles);
  const { colors } = useAppTheme();
  const [data, setData] = useState<StatsData | null>(null);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [syncAction, setSyncAction] = useState(false);
  const [activityRecovery, setActivityRecovery] = useState(false);
  const router = useRouter();
  const [syncStatus, setSyncStatus] = useState<StudySyncStatus>({ pendingCount: 0, failedCount: 0, authRequired: false, lastSuccessfulSyncAt: null });
  const request = useRef(0);
  const activeLoad = useRef<Promise<void> | null>(null);
  const loadStats = useCallback((manual = false) => {
    if (activeLoad.current) return activeLoad.current;
    const id = ++request.current;
    setRefreshing(true);
    setError(null);
    setSyncError(null);
    const work = (async () => {
      try {
        const result = await refreshStudyStats<unknown>({
          manual,
          onData: value => {
            if (request.current !== id) return;
            setData(parseStatsData(value));
            setLoading(false);
          },
          onUpdatedAt: value => { if (request.current === id) setUpdatedAt(value); },
          onSyncError: value => { if (request.current === id) setSyncError(value); },
        });
        if (request.current !== id) return;
        setSyncStatus(result.syncStatus);
        setActivityRecovery(result.activityRecovery);
      } catch (caught) {
        if (request.current === id) setError(caught instanceof Error ? (caught.message.includes('[Network request failed]') ? '暂时无法连接服务器，请检查网络后重试。' : caught.message) : '学习数据读取失败，请重试。');
      } finally {
        if (request.current === id) { setLoading(false); setRefreshing(false); }
      }
    })().finally(() => { if (activeLoad.current === work) activeLoad.current = null; });
    activeLoad.current = work;
    return work;
  }, []);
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
    try { await retryFailedStudyReviews(); await loadStats(true); }
    catch (caught) { Alert.alert('重新提交失败', caught instanceof Error ? caught.message : '请稍后重试。'); }
    finally { setSyncAction(false); }
  };
  const discardSync = () => Alert.alert('丢弃失败记录？', '这些记录将无法恢复。', [
    { text: '取消', style: 'cancel' },
    { text: '丢弃', style: 'destructive', onPress: () => { void discardFailedStudyReviews().then(setSyncStatus).catch((caught) => Alert.alert('丢弃失败', caught instanceof Error ? caught.message : '请稍后重试。')); } },
  ]);
  const needsRecovery = syncStatus.recoveryRequired || activityRecovery;
  const pending = !refreshing && (syncStatus.failedCount > 0 || syncStatus.authRequired || needsRecovery || Boolean(syncError));
  const syncLabel = needsRecovery ? '旧记录待恢复' : syncStatus.authRequired ? '登录后同步' : syncStatus.failedCount > 0 ? `${syncStatus.failedCount}条同步失败` : syncError ? '同步未完成' : '已更新';
  const today = data?.insights.today;
  const progress = today && today.dailyNewGoal > 0 ? Math.min(100, today.newCards / today.dailyNewGoal * 100) : null;
  return <View style={[styles.screen, mode === 'modal' && styles.modalSurface]}>
    {mode === 'modal' && onClose ? <View style={styles.modalToolbar}><TouchableOpacity accessibilityRole="button" accessibilityLabel="关闭学习数据" onPress={onClose} style={styles.iconButton}><Feather name="x" size={22} color={colors.foreground} /></TouchableOpacity></View> : null}
    {loading ? <View style={styles.centerState}><ActivityIndicator color={colors.primary} /><Text style={styles.smallLabel}>正在读取学习数据…</Text></View> : !data ? <View style={styles.centerState}><Feather name="alert-circle" size={30} color={colors.mutedForeground} /><Text style={styles.sectionTitle}>学习数据暂时无法读取</Text><Text style={styles.stateMessage}>{error}</Text><TouchableOpacity accessibilityRole="button" disabled={refreshing} onPress={() => void loadStats(true)} style={styles.primaryButton}><Text style={styles.primaryButtonText}>{refreshing ? '正在重试…' : '重新加载'}</Text></TouchableOpacity></View> : <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void loadStats(true)} colors={[colors.primary]} tintColor={colors.primary} />}>
      <View style={styles.pageHeader}><Text style={styles.pageTitle}>学习数据</Text><View style={styles.headerMeta}><Text style={styles.smallLabel}>{shortDate(data.insights.today.date)} · {['周日', '周一', '周二', '周三', '周四', '周五', '周六'][localDate(data.insights.today.date).getDay()]}</Text><TouchableOpacity accessibilityRole="button" accessibilityLabel="刷新学习数据" disabled={refreshing} onPress={() => void loadStats(true)} style={styles.syncButton}>{refreshing ? <ActivityIndicator size="small" color={colors.primary} /> : <Feather name={pending ? 'alert-circle' : 'check-circle'} size={13} color={pending ? colors.warning : colors.primary} />}<Text style={[styles.syncText, pending && styles.warningText]}>{refreshing ? '更新中' : syncLabel}</Text>{!refreshing ? <Feather name="refresh-cw" size={12} color={colors.mutedForeground} /> : null}</TouchableOpacity></View></View>
      {error ? <View style={styles.errorCard}><Text style={styles.errorText}>更新失败，当前显示上次加载的数据。{error}</Text><TouchableOpacity accessibilityRole="button" onPress={() => void loadStats(true)}><Text style={styles.linkText}>重新加载</Text></TouchableOpacity></View> : null}
      {updatedAt ? <Text style={styles.smallLabel}>数据更新于 {new Date(updatedAt).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</Text> : null}
      {pending ? <View style={styles.notice}><Feather name="cloud-off" size={17} color={colors.warning} /><View style={styles.noticeCopy}><Text style={styles.noticeText}>{needsRecovery ? '旧版待同步记录缺少可确认的账号，已保留在本机，请联系支持恢复。' : syncStatus.authRequired ? '学习记录已保存在本机。登录原账号即可继续同步。' : syncStatus.failedCount > 0 ? `${syncStatus.failedCount}条记录未能同步，云端统计可能尚未包含这些记录` : syncError || '同步未完成，学习记录已保存在本机。'}</Text>{!needsRecovery && syncStatus.authRequired && <TouchableOpacity onPress={() => router.push('/login')}><Text style={styles.linkText}>重新登录</Text></TouchableOpacity>}{!needsRecovery && !syncStatus.authRequired ? <View style={styles.noticeActions}><TouchableOpacity disabled={syncAction} onPress={() => void retrySync()}><Text style={styles.linkText}>{syncAction ? '重试中…' : '重试同步'}</Text></TouchableOpacity>{syncStatus.failedCount > 0 ? <TouchableOpacity disabled={syncAction} onPress={discardSync}><Text style={styles.smallLabel}>丢弃记录</Text></TouchableOpacity> : null}</View> : null}</View></View> : null}
      <View style={styles.todayCard}>
        <View style={styles.sectionHeading}><Text style={styles.todayTitle}>今日学习</Text><View style={styles.streak}><Feather name="zap" size={13} color={colors.primaryDark} /><Text style={styles.streakText}>连续 {data.summary.streak} 天</Text></View></View>
        <View style={styles.todayMetrics}><View style={styles.todayMain}><Text style={styles.todayValue}>{formatStudyDuration(data.insights.today.durationSecs)}</Text><Text style={styles.smallLabel}>学习时长</Text></View><View style={styles.todaySide}><View><Text style={styles.todayCount}>{number(data.insights.today.newCards)}</Text><Text style={styles.smallLabel}>新学</Text></View><View><Text style={styles.todayCount}>{number(data.insights.today.reviewCards)}</Text><Text style={styles.smallLabel}>复习</Text></View></View></View>
        {progress !== null ? <View style={styles.goal}><View style={styles.sectionHeading}><Text style={styles.goalLabel}>{progress >= 100 ? '今日新卡目标已完成' : '今日新卡目标'}</Text><Text style={styles.goalCount}>{number(data.insights.today.newCards)} / {number(data.insights.today.dailyNewGoal)}</Text></View><View accessibilityRole="progressbar" accessibilityLabel="今日新卡目标" accessibilityValue={{ min: 0, max: data.insights.today.dailyNewGoal, now: Math.min(data.insights.today.newCards, data.insights.today.dailyNewGoal) }} style={styles.goalTrack}><View style={[styles.goalFill, { width: `${progress}%` }]} /></View></View> : null}
        {!hasStudy(data.insights.today) && onStudy ? <TouchableOpacity accessibilityRole="button" onPress={onStudy} style={styles.startButton}><Text style={styles.linkText}>开始今天的学习</Text><Feather name="arrow-right" size={16} color={colors.primaryDark} /></TouchableOpacity> : null}
      </View>
      <LearningTrend dailyStats={data.dailyStats} today={data.insights.today.date} />
      <LearningCalendar dailyStats={data.dailyStats} today={data.insights.today.date} />
      <ReviewInsights insights={data.insights} />
      {data.achievements.length > 0 ? <View style={styles.section}><View style={styles.sectionHeading}><Text style={styles.sectionTitle}>学习成就</Text><Text style={styles.caption}>{data.achievements.length} 项</Text></View><View style={styles.panel}>{data.achievements.map((item) => <View key={item.id} style={styles.achievement}><View style={styles.achievementIcon}><Feather name="award" size={20} color={colors.primaryDark} /></View><View style={styles.achievementCopy}><Text style={styles.cardTitle}>{item.title}</Text><Text style={styles.caption}>{item.description}</Text><Text style={styles.achievementDate}>{new Date(item.unlockedAt).toLocaleDateString('zh-CN')}</Text></View></View>)}</View></View> : null}
      {onChangeDeck ? <TouchableOpacity accessibilityRole="button" onPress={onChangeDeck} style={styles.expandButton}><Text style={styles.linkText}>切换牌组</Text></TouchableOpacity> : null}
      <Text style={styles.pageFootnote}>学习量按卡片练习次数统计，重复练习会计入。
走势与日历展示近90天内的学习记录。</Text>
    </ScrollView>}
  </View>;
}

const createStyles = (colors: ThemePalette) => StyleSheet.create({
  ...createSegmentedControlStyles(colors),
  screen: { flex: 1, backgroundColor: colors.background },
  modalSurface: { borderRadius: surfaceRadius.sheet, overflow: 'hidden' },
  modalToolbar: { padding: spacing.md, alignItems: 'flex-end' },
  content: { padding: spacing.lg, paddingBottom: spacing.xl, gap: spacing.lg, maxWidth: 680, width: '100%', alignSelf: 'center' },
  pageHeader: { gap: spacing.xs },
  pageTitle: { color: colors.foreground, fontSize: typography.sizes['2xl'], fontWeight: '700' },
  headerMeta: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing.md },
  syncButton: { flexDirection: 'row', alignItems: 'center', gap: 5, minHeight: 32 },
  syncText: { color: colors.primaryDark, fontSize: 11 },
  warningText: { color: colors.warning },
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
  sectionHeading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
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
  rangeMeta: { marginTop: spacing.md, marginBottom: spacing.md, flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm },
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
  notice: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm, padding: spacing.md, backgroundColor: colors.warningLight, borderRadius: borderRadius.md },
  noticeCopy: { flex: 1, gap: spacing.sm },
  noticeText: { color: colors.foreground, fontSize: typography.sizes.xs, lineHeight: 19 },
  noticeActions: { flexDirection: 'row', gap: spacing.xl, alignItems: 'center' },
  errorCard: { padding: spacing.md, backgroundColor: colors.errorLight, borderRadius: borderRadius.md, gap: spacing.sm },
  errorText: { color: colors.error, fontSize: typography.sizes.xs, lineHeight: 19 },
  centerState: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.md, padding: spacing.xl },
  stateMessage: { color: colors.mutedForeground, fontSize: typography.sizes.sm, textAlign: 'center', lineHeight: 22 },
  primaryButton: { paddingHorizontal: spacing.xl, paddingVertical: spacing.md, borderRadius: borderRadius.full, backgroundColor: colors.primary },
  primaryButtonText: { color: colors.primaryForeground, fontSize: typography.sizes.sm, fontWeight: '600' },
  quietEmpty: { minHeight: 100, alignItems: 'center', justifyContent: 'center', gap: spacing.sm },
});
