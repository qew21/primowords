import { useThemeStyles, useAppTheme } from '../components/AppThemeProvider';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  fetchNotifications,
  fetchNotificationSummary,
  getStoredUser,
  markAllNotificationsRead,
  markNotificationRead,
  type MobileUser,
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

function firstParam(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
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
  const params = useLocalSearchParams<{ locale?: string }>();
  const locale: AppLocale = firstParam(params.locale) === 'en' ? 'en' : 'zh';
  const [user, setUser] = useState<MobileUser | null>(null);
  const [items, setItems] = useState<AppNotification[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);

  const unreadCount = useMemo(() => items.filter((item) => !item.isRead).length, [items]);

  const persistList = useCallback((currentUser: MobileUser, data: NotificationListResponse) => (
    writeNotificationListCache(currentUser.id, data)
  ), []);

  const loadFirstPage = useCallback(async (currentUser: MobileUser, force = false) => {
    if (!force) {
      const cached = await readNotificationListCache(currentUser.id);
      if (cached) {
        setItems(cached.data.notifications);
        setNextCursor(cached.data.nextCursor);
      }
    }
    const [result, summary] = await Promise.all([fetchNotifications(null, 20, force), fetchNotificationSummary(force)]);
    setItems(result.notifications);
    setNextCursor(result.nextCursor);
    await Promise.all([
      persistList(currentUser, result),
      writeNotificationSummaryCache(currentUser.id, summary),
    ]);
  }, [persistList]);

  useEffect(() => {
    let cancelled = false;
    void getStoredUser().then(async (storedUser) => {
      if (cancelled) return;
      setUser(storedUser);
      if (!storedUser) {
        setLoading(false);
        return;
      }
      try {
        await loadFirstPage(storedUser);
      } catch (error: unknown) {
        if (!cancelled) Alert.alert(locale === 'zh' ? '加载失败' : 'Could not load', error instanceof Error ? error.message : 'Error');
      } finally {
        if (!cancelled) setLoading(false);
      }
    });
    return () => { cancelled = true; };
  }, [loadFirstPage, locale]);

  const refresh = async () => {
    if (!user || refreshing) return;
    setRefreshing(true);
    try {
      await loadFirstPage(user, true);
    } catch (error: unknown) {
      Alert.alert(locale === 'zh' ? '刷新失败' : 'Refresh failed', error instanceof Error ? error.message : 'Error');
    } finally {
      setRefreshing(false);
    }
  };

  const loadMore = async () => {
    if (!user || !nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const result = await fetchNotifications(nextCursor);
      setItems((current) => {
        const merged = [...current, ...result.notifications.filter((next) => !current.some((item) => item.id === next.id))];
        void persistList(user, { notifications: merged, nextCursor: result.nextCursor });
        return merged;
      });
      setNextCursor(result.nextCursor);
    } catch {
      // The cached first page remains usable while offline.
    } finally {
      setLoadingMore(false);
    }
  };

  const openItem = async (item: AppNotification) => {
    setExpandedId((current) => current === item.id ? null : item.id);
    if (!user || item.isRead) return;
    try {
      const { readAt } = await markNotificationRead(item.id);
      const updated = items.map((current) => current.id === item.id ? { ...current, isRead: true, readAt } : current);
      setItems(updated);
      await persistList(user, { notifications: updated, nextCursor });
      const cachedSummary = await readNotificationSummaryCache(user.id);
      if (cachedSummary) {
        await writeNotificationSummaryCache(user.id, {
          ...cachedSummary.data,
          unreadCount: Math.max(0, cachedSummary.data.unreadCount - 1),
        });
      }
    } catch {
      // Leave the item unread so it can be retried next time.
    }
  };

  const markAllRead = async () => {
    if (!user || unreadCount === 0) return;
    try {
      await markAllNotificationsRead();
      const readAt = new Date().toISOString();
      const updated = items.map((item) => ({ ...item, isRead: true, readAt: item.readAt || readAt }));
      setItems(updated);
      await persistList(user, { notifications: updated, nextCursor });
      const cachedSummary = await readNotificationSummaryCache(user.id);
      if (cachedSummary) {
        await writeNotificationSummaryCache(user.id, { ...cachedSummary.data, unreadCount: 0 });
      }
    } catch (error: unknown) {
      Alert.alert(locale === 'zh' ? '操作失败' : 'Could not update', error instanceof Error ? error.message : 'Error');
    }
  };

  return (
    <View style={[styles.screen, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
      <View style={styles.header}>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel={locale === 'zh' ? '返回' : 'Back'} onPress={goBack} style={styles.iconButton}>
          <Text style={styles.backIcon}>‹</Text>
        </TouchableOpacity>
        <View style={styles.headerCopy}>
          <Text style={styles.title}>{locale === 'zh' ? '通知与公告' : 'Notifications'}</Text>
          {unreadCount > 0 && <Text style={styles.subtitle}>{locale === 'zh' ? `${unreadCount} 条未读` : `${unreadCount} unread`}</Text>}
        </View>
        <TouchableOpacity accessibilityRole="button" disabled={unreadCount === 0} onPress={() => void markAllRead()} style={styles.markAllButton}>
          <Text style={[styles.markAllText, unreadCount === 0 && styles.markAllDisabled]}>{locale === 'zh' ? '全部已读' : 'Read all'}</Text>
        </TouchableOpacity>
      </View>

      {loading ? (
        <View style={styles.center}><ActivityIndicator color={colors.primary} /></View>
      ) : (
        <FlatList
          data={items}
          keyExtractor={(item) => item.id}
          contentContainerStyle={[styles.list, items.length === 0 && styles.emptyList]}
          refreshing={refreshing}
          onRefresh={() => void refresh()}
          onEndReached={() => void loadMore()}
          onEndReachedThreshold={0.35}
          ListEmptyComponent={(
            <View style={styles.empty}>
              <Text style={styles.emptyIcon}>✉</Text>
              <Text style={styles.emptyTitle}>{locale === 'zh' ? '暂无通知' : 'No notifications'}</Text>
              <Text style={styles.emptyText}>{locale === 'zh' ? '有新公告时会在这里显示。' : 'New announcements will appear here.'}</Text>
            </View>
          )}
          ListFooterComponent={loadingMore ? <ActivityIndicator style={styles.footerLoader} color={colors.primary} /> : null}
          renderItem={({ item }) => {
            const expanded = expandedId === item.id;
            return (
              <TouchableOpacity onPress={() => void openItem(item)} activeOpacity={0.78} style={[styles.card, !item.isRead && styles.cardUnread]}>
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
  markAllButton: { minWidth: 68, alignItems: 'flex-end', paddingVertical: spacing.sm },
  markAllText: { color: colors.primary, fontSize: typography.sizes.sm, fontWeight: typography.weights.semibold },
  markAllDisabled: { color: colors.mutedForeground },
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
