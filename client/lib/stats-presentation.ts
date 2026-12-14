import type { AppLocale } from '../../shared/preferences';
import { formatLocalDateKey } from './date-key';

export type DailyStat = { date: string; cardsStudied: number; newCards: number; reviewCards: number; durationSecs: number; sessions: number };
export type StatsData = {
  summary: { totalCards: number; totalNewCards: number; totalReviewCards: number; totalDuration: number; studyDays: number; streak: number };
  dailyStats: DailyStat[];
  insights: {
    trackedReviews: number;
    today: DailyStat & { dailyNewGoal: number; goalProgressPercent: number };
    accuracy: { overall: number | null; newCards: number | null; reviewCards: number | null };
    difficulty: Record<'again' | 'hard' | 'good' | 'easy', number>;
    recentDifficultWords: Array<{ word: string; againCount: number; hardCount: number; totalDifficult: number; lastReviewed: string }>;
  };
  achievements: Array<{ id: string; title: string; description: string; unlockedAt: string }>;
};
export type StatsRange = 7 | 30 | 90;
export type TrendMetric = 'durationSecs' | 'cardsStudied';

export function parseStatsData(value: unknown, locale: AppLocale = 'zh'): StatsData {
  const fail = (field: string): never => { throw new Error(locale === 'zh'
    ? `学习数据不完整（${field}），请刷新重试。若仍失败，请通过反馈联系我们。`
    : `Incomplete statistics (${field}). Refresh and try again. If the problem continues, contact support through Feedback.`); };
  const object = (item: unknown, field: string): Record<string, unknown> => item !== null && typeof item === 'object' && !Array.isArray(item) ? item as Record<string, unknown> : fail(field);
  const numbers = (item: Record<string, unknown>, fields: string[], path: string) => {
    for (const field of fields) if (typeof item[field] !== 'number' || !Number.isFinite(item[field]) || (item[field] as number) < 0) fail(`${path}.${field}`);
  };
  const text = (item: Record<string, unknown>, field: string, path: string) => { if (typeof item[field] !== 'string') fail(`${path}.${field}`); };
  const array = (item: unknown, path: string): unknown[] => Array.isArray(item) ? item : fail(path);
  const day = (item: unknown, path: string) => {
    const row = object(item, path);
    numbers(row, ['cardsStudied', 'newCards', 'reviewCards', 'durationSecs', 'sessions'], path);
    if (typeof row.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(row.date) || formatLocalDateKey(localDate(row.date)) !== row.date) fail(`${path}.date`);
    return row;
  };
  const root = object(value, 'response');
  numbers(object(root.summary, 'summary'), ['totalCards', 'totalNewCards', 'totalReviewCards', 'totalDuration', 'studyDays', 'streak'], 'summary');
  const dates = new Set<string>();
  array(root.dailyStats, 'dailyStats').forEach((item, i) => {
    const row = day(item, `dailyStats[${i}]`);
    if (dates.has(row.date as string)) fail(locale === 'zh' ? 'dailyStats 重复日期' : 'dailyStats duplicate date');
    dates.add(row.date as string);
  });
  const insights = object(root.insights, 'insights');
  numbers(insights, ['trackedReviews'], 'insights');
  numbers(day(insights.today, 'insights.today'), ['dailyNewGoal', 'goalProgressPercent'], 'insights.today');
  numbers(object(insights.difficulty, 'difficulty'), ['again', 'hard', 'good', 'easy'], 'difficulty');
  if (Object.values(insights.difficulty as Record<string, number>).reduce((sum, count) => sum + count, 0) !== insights.trackedReviews) fail(locale === 'zh' ? 'difficulty 评分总数' : 'difficulty rating total');
  const accuracy = object(insights.accuracy, 'accuracy');
  for (const field of ['overall', 'newCards', 'reviewCards']) if (accuracy[field] !== null && (typeof accuracy[field] !== 'number' || !Number.isFinite(accuracy[field]) || (accuracy[field] as number) < 0 || (accuracy[field] as number) > 100)) fail(`accuracy.${field}`);
  array(insights.recentDifficultWords, 'recentDifficultWords').forEach((item, i) => {
    const row = object(item, `recentDifficultWords[${i}]`);
    text(row, 'word', 'recentDifficultWords');
    numbers(row, ['againCount', 'hardCount', 'totalDifficult'], 'recentDifficultWords');
    if (typeof row.lastReviewed !== 'string' || !Number.isFinite(Date.parse(row.lastReviewed))) fail('recentDifficultWords.lastReviewed');
  });
  array(root.achievements, 'achievements').forEach((item, i) => {
    const row = object(item, `achievements[${i}]`);
    for (const field of ['id', 'title', 'description']) text(row, field, 'achievements');
    if (typeof row.unlockedAt !== 'string' || !Number.isFinite(Date.parse(row.unlockedAt))) fail('achievements.unlockedAt');
  });
  return value as StatsData;
}

export function localDate(key: string) {
  const [year, month, day] = key.split('-').map(Number);
  return new Date(year, month - 1, day, 12);
}

export function shiftDate(key: string, offset: number) {
  const date = localDate(key);
  date.setDate(date.getDate() + offset);
  return formatLocalDateKey(date);
}

export function shortDate(key: string, locale: AppLocale = 'zh') {
  const date = localDate(key);
  if (locale === 'en') return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  return `${date.getMonth() + 1}月${date.getDate()}日`;
}

export function formatStudyDuration(seconds: number, locale: AppLocale = 'zh') {
  const zh = locale === 'zh';
  if (seconds < 60) return seconds > 0 ? `${Math.floor(seconds)}${zh ? '秒' : 's'}` : (zh ? '0分钟' : '0m');
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}${zh ? '分钟' : 'm'}`;
  const rest = minutes % 60;
  return `${Math.floor(minutes / 60)}${zh ? '小时' : 'h'}${rest ? (zh ? `${rest}分` : ` ${rest}m`) : ''}`;
}

export function hasStudy(stat: DailyStat) {
  return stat.cardsStudied > 0 || stat.durationSecs > 0 || stat.sessions > 0;
}

export function getRangeStats(dailyStats: DailyStat[], end: string, range: StatsRange) {
  const start = shiftDate(end, 1 - range);
  const byDate = new Map(dailyStats.map((item) => [item.date, item]));
  // The API omits days with no activity. Only those valid, absent days are zero-filled.
  const days: DailyStat[] = Array.from({ length: range }, (_, index) => {
    const date = shiftDate(start, index);
    return byDate.get(date) ?? { date, cardsStudied: 0, newCards: 0, reviewCards: 0, durationSecs: 0, sessions: 0 };
  });
  return {
    start, end, days,
    cards: days.reduce((sum, item) => sum + item.cardsStudied, 0),
    newCards: days.reduce((sum, item) => sum + item.newCards, 0),
    reviewCards: days.reduce((sum, item) => sum + item.reviewCards, 0),
    duration: days.reduce((sum, item) => sum + item.durationSecs, 0),
    studyDays: days.filter(hasStudy).length,
  };
}

export function getTrendBars(days: DailyStat[], metric: TrendMetric, range: StatsRange) {
  const size = range === 90 ? 7 : 1;
  const bars: Array<{ start: string; end: string; value: number }> = [];
  for (let index = 0; index < days.length; index += size) {
    const group = days.slice(index, index + size);
    bars.push({ start: group[0].date, end: group[group.length - 1].date, value: group.reduce((sum, item) => sum + item[metric], 0) });
  }
  return bars;
}

export function getCalendarWeeks(monthKey: string) {
  const [year, month] = monthKey.split('-').map(Number);
  const first = new Date(year, month - 1, 1, 12);
  const last = new Date(year, month, 0, 12).getDate();
  const offset = (first.getDay() + 6) % 7;
  const cells = Array.from({ length: Math.ceil((last + offset) / 7) * 7 }, (_, index) => {
    const day = index - offset + 1;
    return day < 1 || day > last ? null : { day, date: formatLocalDateKey(new Date(year, month - 1, day, 12)) };
  });
  return Array.from({ length: cells.length / 7 }, (_, index) => cells.slice(index * 7, index * 7 + 7));
}

export function blendStatColor(surface: string, accent: string, amount: number) {
  const channels = [1, 3, 5].map((index) => Math.round(parseInt(surface.slice(index, index + 2), 16) * (1 - amount) + parseInt(accent.slice(index, index + 2), 16) * amount));
  return `rgb(${channels.join(',')})`;
}
