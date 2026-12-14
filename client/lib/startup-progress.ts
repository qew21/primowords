import type { QuestContentSyncState } from './quest-content-store.types';

export const STARTUP_STEPS = ['启动检查', '任务内容', '完成'] as const;
export type StartupProgress = {
  step: number;
  phase?: QuestContentSyncState['phase'];
  operation: 'startup' | 'first-install' | 'data-update';
  message: string;
  detail?: string;
  fraction?: number;
};
export const INITIAL_STARTUP_PROGRESS: StartupProgress = { step: 0, operation: 'startup', message: '正在读取登录状态…' };

function operation(previous: StartupProgress, incoming?: StartupProgress['operation']): StartupProgress['operation'] {
  if (previous.operation === 'first-install' || incoming === 'first-install') return 'first-install';
  if (previous.operation === 'data-update' || incoming === 'data-update') return 'data-update';
  return 'startup';
}

export function questStartupProgress(previous: StartupProgress, state: QuestContentSyncState): StartupProgress {
  if (state.status === 'error') return previous;
  const result: StartupProgress = { step: 1, phase: state.phase, operation: operation(previous, state.operation), message: state.message ?? '正在检查本地任务内容…' };
  if (state.phase === 'decompressing' && state.totalBytes !== undefined && state.totalBytes > 0
    && state.completedBytes !== undefined && state.completedBytes >= 0 && state.completedBytes <= state.totalBytes) {
    result.fraction = state.completedBytes / state.totalBytes;
    result.detail = `已处理 ${(state.completedBytes / 1024 / 1024).toFixed(1)} / ${(state.totalBytes / 1024 / 1024).toFixed(1)} MB`;
  }
  return result;
}

export function englishStartupMessage(progress: StartupProgress) {
  if (progress.step === 0) return 'Checking your session…';
  if (progress.step === 2) return 'Finishing setup…';
  switch (progress.phase) {
    case 'copying': return 'Reading bundled quests…';
    case 'decompressing': return 'Unpacking quests…';
    case 'activating': return 'Saving quests on this device…';
    case 'validating': return 'Verifying local quests and search…';
    case 'audio-index': return 'Checking quest audio…';
    default: return 'Checking local quests…';
  }
}
