import { fetchStats } from './api';
import { recordAppLog } from './app-logger';
import { getStudySyncStatus, flushStudySyncQueue, type StudySyncStatus } from './study-sync-queue';
import { flushStudyActivityQueue, getLastStudyActivitySyncAt, hasUnownedStudyActivity } from './study-activity-queue';

const syncStamp = (review: string | null, activity: string | null) => `${review ?? ''}:${activity ?? ''}`;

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
  if (reviews.status === 'rejected') recordAppLog('warn', ['[statistics] review sync', reviews.reason]);
  if (activity.status === 'rejected') recordAppLog('warn', ['[statistics] activity sync', activity.reason]);
  // Queued reviews have a live status subscription. Only signal rejected
  // uploads separately, without copying transport or storage errors into UI state.
  options.onSyncError(reviews.status === 'rejected' || activity.status === 'rejected' ? '本机记录待同步' : null);
  // The initial read can paint immediately. Await it only before a final fresh
  // snapshot, so an earlier response cannot replace post-upload statistics.
  await initialRead;
  const afterStamp = syncStamp(after.lastSuccessfulSyncAt, activityAfter);
  if (afterStamp !== beforeStamp) {
    options.onData(await fetchStats<T>(90, { forceRefresh: true, syncAt: afterStamp, onUpdatedAt: options.onUpdatedAt }));
  } else if (!readSucceeded) throw readError;
  return { syncStatus: after, activityRecovery };
}
