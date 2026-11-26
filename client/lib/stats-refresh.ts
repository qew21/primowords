import { fetchStats } from './api';
import { getStudySyncStatus, flushStudySyncQueue, type StudySyncStatus } from './study-sync-queue';
import { flushStudyActivityQueue, getLastStudyActivitySyncAt, hasUnownedStudyActivity } from './study-activity-queue';

const syncStamp = (review: string | null, activity: string | null) => `${review ?? ''}:${activity ?? ''}`;
const message = (error: unknown) => error instanceof Error ? error.message : '同步失败，记录已保存在本机，请重试。';

/** Render cached/available statistics while durable uploads run independently. */
export async function refreshStudyStats<T>(options: {
  manual?: boolean;
  onData: (value: T) => void;
  onUpdatedAt: (value: string) => void;
  onSyncError: (value: string | null) => void;
}): Promise<{ syncStatus: StudySyncStatus; activityRecovery: boolean }> {
  const [before, activityBefore] = await Promise.all([getStudySyncStatus(), getLastStudyActivitySyncAt()]);
  const beforeStamp = syncStamp(before.lastSuccessfulSyncAt, activityBefore);
  let readSucceeded = false;
  let readError: unknown;
  const initialRead = fetchStats<T>(90, {
    forceRefresh: options.manual && before.pendingCount === 0,
    syncAt: beforeStamp, refreshOnSyncChange: true, onUpdatedAt: options.onUpdatedAt,
  }).then(value => { options.onData(value); readSucceeded = true; }).catch(error => { readError = error; });

  // Explicit data-page entry bypasses the normal five-minute upload window.
  // Each queue still sends nothing when empty and preserves unacknowledged data.
  const [reviews, activity] = await Promise.allSettled([flushStudySyncQueue(true), flushStudyActivityQueue(true)]);
  const [after, activityAfter, activityRecovery] = await Promise.all([
    reviews.status === 'fulfilled' ? Promise.resolve(reviews.value) : getStudySyncStatus(),
    getLastStudyActivitySyncAt(), hasUnownedStudyActivity(),
  ]);
  const failures = [
    ...(reviews.status === 'rejected' ? [message(reviews.reason)] : []),
    ...(activity.status === 'rejected' ? [message(activity.reason)] : []),
    ...(after.pendingCount > 0 && !after.authRequired ? ['部分学习记录同步未完成，记录已保存在本机，请检查网络后重试。'] : []),
  ];
  options.onSyncError(failures.length ? [...new Set(failures)].join('\n') : null);
  // The initial read can paint immediately. Await it only before a final fresh
  // snapshot, so an earlier response cannot replace post-upload statistics.
  await initialRead;
  const afterStamp = syncStamp(after.lastSuccessfulSyncAt, activityAfter);
  if (afterStamp !== beforeStamp) {
    options.onData(await fetchStats<T>(90, { forceRefresh: true, syncAt: afterStamp, onUpdatedAt: options.onUpdatedAt }));
  } else if (!readSucceeded) throw readError;
  return { syncStatus: after, activityRecovery };
}
