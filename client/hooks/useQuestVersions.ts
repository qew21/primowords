import { useCallback, useEffect, useState } from 'react';
import { recordAppLog } from '../lib/app-logger';
import { useAppPreferences } from '../lib/app-preferences';
import { readLocalQuestVersions } from '../lib/quest-content-store';
import type { QuestCatalogResponse } from '../types/genshin';

type Snapshot = { key: string } & (
  { status: 'ready'; versions: QuestCatalogResponse['versions'] }
  | { status: 'error' }
);

// Preload independently of the current directory, list filters, or reader route.
export function useQuestVersions(archiveAccess: boolean, accessThroughVersion: string) {
  const english = useAppPreferences().locale === 'en';
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt(value => value + 1), []);
  const key = JSON.stringify([archiveAccess, accessThroughVersion, attempt]);
  useEffect(() => {
    let active = true;
    void readLocalQuestVersions({ archiveAccess, accessThroughVersion }).then(versions => {
      if (!versions.length) throw new Error('本地任务版本目录为空，请重新启动应用检查任务内容后重试。');
      if (active) setSnapshot({ key, status: 'ready', versions });
    }).catch(caught => {
      if (!active) return;
      recordAppLog('warn', ['[quests] read version directory', caught]);
      setSnapshot({ key, status: 'error' });
    });
    return () => { active = false; };
  }, [archiveAccess, accessThroughVersion, key]);
  const current = snapshot?.key === key ? snapshot : null;
  return {
    versions: current?.status === 'ready' ? current.versions : [],
    loading: current === null,
    error: current?.status === 'error' ? (english ? 'Could not load the version list.' : '暂时无法读取版本列表。') : null,
    retry,
  };
}
