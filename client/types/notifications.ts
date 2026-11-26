export type NotificationSummary = {
  total: number;
  unreadCount: number;
  latestPublishedAt: string | null;
};

export type AppNotification = {
  id: string;
  title: string;
  body: string;
  publishedAt: string;
  expiresAt: string | null;
  readAt: string | null;
  isRead: boolean;
};

export type NotificationListResponse = {
  notifications: AppNotification[];
  nextCursor: string | null;
};
