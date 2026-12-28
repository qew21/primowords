import { useAppPreferences } from '../lib/app-preferences';
import { useThemeStyles, useAppTheme } from '../components/AppThemeProvider';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'expo-router';
import { ActivityIndicator, FlatList, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { recordAppLog } from '../lib/app-logger';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  fetchNotifications,
  fetchNotificationSummary,
  getStoredUser,
  markAllNotificationsRead,
  markNotificationRead,
} from '../lib/api';
import {
  readNotificationListCache,
  readNotificationSummaryCache,
  writeNotificationListCache,
  writeNotificationSummaryCache,
} from '../lib/notification-cache';
import type { AppNotification, NotificationListResponse } from '../types/notifications';
import type { AppLocale } from '../../shared/preferences';
import { borderRadius, shadows, spacing, typography, type ThemePalette } from '../theme';
import { useSafeBack } from '../hooks/useSafeBack';

type LoadSource = 'initial' | 'retry' | 'refresh' | 'more';

function checkPage(page: NotificationListResponse, cursor: string | null) {
  if (!page || !Array.isArray(page.notifications)
    || page.notifications.some(item => !item || typeof item.id !== 'string' || !item.id ||
      typeof item.title !== 'string' || typeof item.body !== 'string' || typeof item.isRead !== 'boolean' ||
      !Number.isFinite(Date.parse(item.publishedAt)))
    || (page.nextCursor !== null && (typeof page.nextCursor !== 'string' || !page.nextCursor ||
      page.nextCursor === cursor || !page.notifications.length))) {
    throw new Error('Invalid notification page');
  }
}

function logIssue(operation: string, error: unknown) {
  recordAppLog('warn', [`[notifications] ${operation}`, error]);
}

function formatDate(value: string, locale: AppLocale) {
  try {
    return new Intl.DateTimeFormat(locale === 'zh' ? 'zh-CN' : 'en', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    }).format(new Date(value));
  } catch {
    return value;
  }
}

export default function NotificationsScreen() {
  const styles = useThemeStyles(createStyles);
  const { colors } = useAppTheme();

  const goBack = useSafeBack();
  const insets = useSafeAreaInsets();
  const { locale } = useAppPreferences();
  const router = useRouter();
  const zh = locale === 'zh';
  const [page, setPage] = useState<NotificationListResponse | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [loading, setLoading] = useState<LoadSource | null>('initial');
  const [issue, setIssue] = useState<'login' | 'retry' | 'more' | null>(null);
  const [markAll, setMarkAll] = useState<'busy' | 'retry' | null>(null);
  const latest = useRef<NotificationListResponse | null>(null);
  const owner = useRef<string | null>(null);
  const request = useRef(0);
  const busy = useRef(false);
  const reading = useRef(new Set<string | null>());
  const readVersion = useRef(0);
  const writes = useRef(Promise.resolve());
  const unreadCount = page ? page.notifications.filter(item => !item.isRead).length : 0;

  // Serialize list snapshots and summary patches, including concurrent reads.
  const persist = useCallback((id: string, write: () => Promise<void>) => {
    writes.current = writes.current.then(async () => {
      if (owner.current === id) await write();
    }).catch(error => logIssue('cache write', error));
  }, []);
  const display = useCallback((value: NotificationListResponse | null) => {
    latest.current = value;
    setPage(value);
  }, []);

  const load = useCallback(async (source: LoadSource, retryPage = false) => {
    if (busy.current) return;
    const more = source === 'more';
    const cursor = more ? latest.current?.nextCursor : null;
    if (more && !cursor) return;
    busy.current = true;
    const token = ++request.current;
    const current = () => token === request.current;
    setLoading(source);
    try {
      const user = await getStoredUser();
      if (!current()) return;
      if (!user || owner.current !== user.id) {
        display(null);
        setExpandedId(null);
        setMarkAll(null);
        owner.current = user?.id ?? null;
        if (!user || more) {
          setIssue(user ? 'retry' : 'login');
          return;
        }
      }
      const id = user.id;
      let force = source === 'retry' || source === 'refresh' || retryPage;
      if (source === 'initial') {
        try {
          const cached = await readNotificationListCache(id);
          if (!current()) return;
          if (cached) {
            checkPage(cached.data, null);
            if (cached.data.notifications.length) display(cached.data);
          }
        } catch (error) {
          logIssue('cache read', error);
          if (!current()) return;
          force = true;
        }
      }
      if (!more) {
        // The badge is independent of the list and must never hold it back.
        const version = readVersion.current;
        void fetchNotificationSummary(force).then(summary => {
          if (current() && readVersion.current === version) persist(id, () => writeNotificationSummaryCache(id, summary));
        }).catch(error => logIssue('summary', error));
      }
      const result = await fetchNotifications(cursor, 20, force);
      if (!current()) return;
      checkPage(result, cursor ?? null);
      const previous = new Map(latest.current?.notifications.map(item => [item.id, item]));
      const notifications = more ? [...previous.values()] : [];
      for (const item of result.notifications) {
        const prior = previous.get(item.id);
        if (more && prior) continue;
        // Opening a cached notification may finish before the first page.
        notifications.push(prior?.isRead && !item.isRead ? { ...item, isRead: true, readAt: prior.readAt } : item);
      }
      const next = { notifications, nextCursor: result.nextCursor };
      display(next);
      setIssue(null);
      persist(id, () => writeNotificationListCache(id, next));
    } catch (error) {
      logIssue(source, error);
      if (current()) setIssue(more ? 'more' : 'retry');
    } finally {
      if (current()) { busy.current = false; setLoading(null); }
    }
  }, [display, persist]);

  useEffect(() => {
    void load('initial');
    return () => { request.current += 1; busy.current = false; owner.current = null; };
  }, [load]);

  const markRead = async (itemId: string | null) => {
    const id = owner.current;
    if (!id || reading.current.has(itemId) || reading.current.has(null)) return;
    reading.current.add(itemId);
    if (itemId === null) setMarkAll('busy');
    try {
      const readAt = itemId === null
        ? await markAllNotificationsRead().then(() => new Date().toISOString())
        : (await markNotificationRead(itemId)).readAt;
      if (owner.current !== id || !latest.current) return;
      readVersion.current += 1;
      const next = {
        ...latest.current,
        notifications: latest.current.notifications.map(item =>
          !item.isRead && (itemId === null || item.id === itemId) ? { ...item, isRead: true, readAt } : item),
      };
      display(next);
      if (itemId === null) setMarkAll(null);
      persist(id, () => writeNotificationListCache(id, next));
      persist(id, async () => {
        const cached = await readNotificationSummaryCache(id);
        if (cached && owner.current === id) {
          await writeNotificationSummaryCache(id, {
            ...cached.data,
            unreadCount: itemId === null ? 0 : Math.max(0, cached.data.unreadCount - 1),
          });
        }
      });
    } catch (error) {
      logIssue(itemId === null ? 'mark all' : 'mark read', error);
      if (itemId === null && owner.current === id) setMarkAll('retry');
    } finally {
      reading.current.delete(itemId);
    }
  };

  const openItem = (item: AppNotification) => {
    setExpandedId(expandedId === item.id ? null : item.id);
    if (expandedId !== item.id && !item.isRead) void markRead(item.id);
  };

  return (
    <View style={[styles.screen, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
      <View style={styles.header}>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel={locale === 'zh' ? '返回' : 'Back'} onPress={goBack} style={styles.iconButton}>
          <Text style={styles.backIcon}>‹</Text>
        </TouchableOpacity>
        <View style={styles.headerCopy}>
          <Text style={styles.title}>{locale === 'zh' ? '通知与公告' : 'Notifications'}</Text>
          {unreadCount > 0 && <Text style={styles.subtitle}>{zh ? `${unreadCount} 条未读` : `${unreadCount} unread`}</Text>}
        </View>
        {unreadCount > 0 ? <TouchableOpacity accessibilityRole="button" disabled={markAll === 'busy'} onPress={() => void markRead(null)} style={styles.markAllButton}>
          {markAll === 'busy' ? <ActivityIndicator color={colors.primary} /> :
            <Text style={styles.markAllText}>{markAll === 'retry' ? (zh ? '重试全部已读' : 'Retry read all') : (zh ? '全部已读' : 'Read all')}</Text>}
        </TouchableOpacity> : <View style={styles.markAllButton} />}
      </View>

      {!page || (issue === 'retry' && !page.notifications.length) ? (
        <View style={styles.center}>
          {loading ? <ActivityIndicator color={colors.primary} /> : <>
            <Text style={styles.emptyText}>{issue === 'login'
              ? (zh ? '登录后即可查看通知。' : 'Sign in to view notifications.')
              : (zh ? '暂时无法查看通知。' : 'Notifications are unavailable.')}</Text>
            <TouchableOpacity accessibilityRole="button" style={styles.actionButton} onPress={() => issue === 'login' ? router.push('/login') : void load('retry')}>
              <Text style={styles.markAllText}>{issue === 'login' ? (zh ? '登录' : 'Sign in') : (zh ? '重新加载' : 'Reload')}</Text>
            </TouchableOpacity>
          </>}
        </View>
      ) : (
        <FlatList
          data={page.notifications}
          keyExtractor={(item) => item.id}
          contentContainerStyle={[styles.list, !page.notifications.length && styles.emptyList]}
          refreshing={loading === 'refresh'}
          onRefresh={() => void load('refresh')}
          onEndReached={() => { if (!issue) void load('more'); }}
          onEndReachedThreshold={0.35}
          ListEmptyComponent={(
            <View style={styles.empty}>
              <Text style={styles.emptyIcon}>✉</Text>
              <Text style={styles.emptyTitle}>{locale === 'zh' ? '暂无通知' : 'No notifications'}</Text>
              <Text style={styles.emptyText}>{locale === 'zh' ? '有新公告时会在这里显示。' : 'New announcements will appear here.'}</Text>
            </View>
          )}
          ListFooterComponent={loading === 'more' ? <ActivityIndicator style={styles.footerLoader} color={colors.primary} /> :
            issue === 'retry' || page.nextCursor ? (
              <TouchableOpacity accessibilityRole="button" disabled={loading !== null} style={styles.actionButton} onPress={() => void load(issue === 'retry' ? 'refresh' : 'more', issue === 'more')}>
                <Text style={styles.markAllText}>{issue === 'retry' ? (zh ? '刷新通知' : 'Refresh notifications') : (zh ? '加载更多' : 'Load more')}</Text>
              </TouchableOpacity>
            ) : null}
          renderItem={({ item }) => {
            const expanded = expandedId === item.id;
            return (
              <TouchableOpacity accessibilityRole="button" accessibilityState={{ expanded }} onPress={() => openItem(item)} activeOpacity={0.78} style={[styles.card, !item.isRead && styles.cardUnread]}>
                <View style={styles.cardHeader}>
                  <View style={styles.cardTitleRow}>
                    {!item.isRead && <View style={styles.unreadDot} />}
                    <Text style={[styles.cardTitle, !item.isRead && styles.cardTitleUnread]}>{item.title}</Text>
                  </View>
                  <Text style={styles.date}>{formatDate(item.publishedAt, locale)}</Text>
                </View>
                <Text numberOfLines={expanded ? undefined : 2} style={styles.body}>{item.body}</Text>
                <Text style={styles.expandHint}>{expanded ? (locale === 'zh' ? '收起' : 'Collapse') : (locale === 'zh' ? '查看详情' : 'View details')}</Text>
              </TouchableOpacity>
            );
          }}
        />
      )}
    </View>
  );
}

const createStyles = (colors: ThemePalette) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  header: { minHeight: 64, flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.md, borderBottomWidth: 1, borderBottomColor: colors.border, backgroundColor: colors.surface },
  iconButton: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center', borderRadius: borderRadius.full },
  backIcon: { marginTop: -4, color: colors.foreground, fontSize: 36, fontWeight: typography.weights.normal },
  headerCopy: { flex: 1, alignItems: 'center' },
  title: { color: colors.foreground, fontSize: typography.sizes.lg, fontWeight: typography.weights.semibold },
  subtitle: { marginTop: 2, color: colors.error, fontSize: typography.sizes.xs },
  markAllButton: { minWidth: 68, minHeight: 44, alignItems: 'flex-end', justifyContent: 'center' },
  markAllText: { color: colors.primary, fontSize: typography.sizes.sm, fontWeight: typography.weights.semibold },
  actionButton: { minWidth: 88, minHeight: 44, alignSelf: 'center', alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.md },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  list: { padding: spacing.lg, paddingBottom: spacing['3xl'], gap: spacing.md },
  emptyList: { flexGrow: 1, justifyContent: 'center' },
  empty: { alignItems: 'center', padding: spacing.xl },
  emptyIcon: { color: colors.mutedForeground, fontSize: 40 },
  emptyTitle: { marginTop: spacing.md, color: colors.foreground, fontSize: typography.sizes.lg, fontWeight: typography.weights.semibold },
  emptyText: { marginTop: spacing.xs, color: colors.mutedForeground, fontSize: typography.sizes.sm },
  card: { padding: spacing.lg, borderWidth: 1, borderColor: colors.border, borderRadius: borderRadius.xl, backgroundColor: colors.surface, ...shadows.sm },
  cardUnread: { borderColor: colors.primaryLight, backgroundColor: colors.primarySoft },
  cardHeader: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: spacing.md },
  cardTitleRow: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  unreadDot: { width: 8, height: 8, borderRadius: borderRadius.full, backgroundColor: colors.error },
  cardTitle: { flex: 1, color: colors.foreground, fontSize: typography.sizes.base, fontWeight: typography.weights.medium },
  cardTitleUnread: { fontWeight: typography.weights.bold },
  date: { color: colors.mutedForeground, fontSize: typography.sizes.xs },
  body: { marginTop: spacing.md, color: colors.mutedForeground, fontSize: typography.sizes.sm, lineHeight: 22 },
  expandHint: { marginTop: spacing.sm, color: colors.primary, fontSize: typography.sizes.xs, fontWeight: typography.weights.semibold },
  footerLoader: { paddingVertical: spacing.lg },
});
