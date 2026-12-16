import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { useRouter, useLocalSearchParams, useFocusEffect } from 'expo-router';
import { randomUUID } from 'expo-crypto';
import type { useReadingProgress } from '../hooks/useReadingProgress';
import { publicClientConfig } from '../lib/public-client-config';
import { readStudyPreferencesCache } from '../lib/study-preferences-cache';
import { getQuestOfflineStatus, readLocalQuestDetail, readLocalQuestVersions } from '../lib/quest-content-store.web';
import type { StoryAccess, StoryAnchor, StoryScope, StoryTurn } from './story-agent';
import { conversationParams, newThreadId, practiceTarget } from './reading-conversations';
import { readPracticeContext } from './reading-question-bank.web';
import type { ReadingPracticeContext } from './reading-tutor';
import { defaultStoryScope, resolveStoryScope, latestStoryVersion, makeStoryScopePreference, pendingStoryScopeUpdate, sortStoryVersionsNewestFirst, type StoryScopePreference } from './story-scope';
import { readAccountQuestPlaybackHistory } from './browser-story-playback.web';
import { readStoryScopePreference, readStoryThread, resolveStoryThread, saveStoryScopePreference } from './browser-story-history.web';
import { reportStoryUiError } from './story-chat-helpers.web';

const ATTACHED: StoryScope = { kind: 'attached' };
type Panel = 'history' | 'scope' | 'scope-update' | 'preference';
type Recent = { anchor: StoryAnchor; title: string; version: string };

async function readLocalAccess(account: string): Promise<StoryAccess> {
  const cached = await readStudyPreferencesCache(account);
  const capabilities = cached?.value.capabilities;
  if (!capabilities) return { archiveAccess: false, accessThroughVersion: '' };
  const offline = capabilities.favorites ? await getQuestOfflineStatus() : null;
  const cap = capabilities.questAccessVersion;
  const installed = offline?.latestSnapshot;
  return {
    archiveAccess: capabilities.questArchive,
    accessThroughVersion: installed && (cap === 'public' || cap === 'unknown' || installed.localeCompare(cap, undefined, { numeric: true }) > 0)
      ? installed : cap,
  };
}

export async function describeAnchor(anchor: StoryAnchor | null, versions: string[]): Promise<Recent | null> {
  if (!anchor) return null;
  const quest = await readLocalQuestDetail(anchor.questId);
  if (!quest || !versions.includes(quest.version) || !quest.dialogue.some(line => String(line.id) === anchor.itemId)) return null;
  return { anchor, title: quest.title.zh || quest.title.en, version: quest.version };
}

export function useStoryConversation(account: string, reading: ReturnType<typeof useReadingProgress>) {
  const router = useRouter();
  const route = useLocalSearchParams<{ practiceQuest?: string; practiceQuestion?: string; conversation?: string }>();
  // The URL selects the initial thread. Updating the active screen's params must
  // not restart loading and overwrite the learner's draft or an in-flight reply.
  const [{ practiceQuest, practiceQuestion, conversation }] = useState(route);
  const [practice, setPractice] = useState<ReadingPracticeContext>();
  const [panel, setPanel] = useState<Panel | null>(null);
  const [panelError, setPanelError] = useState('');
  const [beforePosition, setBeforePosition] = useState<number | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [thread, setThread] = useState(randomUUID);
  // The displayed snapshot is independent of the latest history list in other tabs.
  const [threadUpdatedAt, setThreadUpdatedAt] = useState<number | null>(null);
  const [turns, setTurns] = useState<StoryTurn[]>([]);
  const [scope, setScope] = useState<StoryScope>(ATTACHED);
  const [scopePreference, setScopePreference] = useState<StoryScopePreference | null>(null);
  const [access, setAccess] = useState<StoryAccess | null>(null);
  const [versions, setVersions] = useState<string[]>([]);
  const [anchor, setAnchor] = useState<Recent | null>(null);
  const [recent, setRecent] = useState<Recent[]>([]);
  const [recentError, setRecentError] = useState('');
  const [loading, setLoading] = useState(true);
  const [changing, setChanging] = useState(false);
  const [loadRevision, setLoadRevision] = useState(0);
  const [question, setQuestion] = useState('');
  const [error, setError] = useState('');
  const scrollToLatest = useRef(false);
  const followReply = useRef(false);
  const demoMode = Platform.OS === 'web' && publicClientConfig.localMode;

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    void (async () => {
      const [localAccess, savedScopePreference] = await Promise.all([
        readLocalAccess(account), readStoryScopePreference(account),
      ]);
      const allowed = sortStoryVersionsNewestFirst((await readLocalQuestVersions(localAccess)).map(entry => entry.version));
      if (!allowed.length) throw new Error('没有可用的本地剧情版本，请检查内容索引与任务正文是否来自同一内容包。');
      if (demoMode && allowed.length !== 1) {
        throw new Error(`演示内容应当只有一个剧情范围，当前读取到 ${allowed.length} 个；请检查本地内容包。`);
      }
      const target = practiceTarget(practiceQuest, practiceQuestion);
      const existingId = await resolveStoryThread(account, target, conversation);
      const existing = existingId ? await readStoryThread(account, existingId) : null;
      if (existing) existing.scope = resolveStoryScope(existing.scope, allowed);
      let exercise = existing?.turns[0]?.practice;
      if (target) {
        const quest = await readLocalQuestDetail(target.questId);
        if (!quest || !allowed.includes(quest.version)) throw new Error('本地内容中没有这个任务。');
        const current = await readPracticeContext(quest, target.questionId);
        if (exercise && (exercise.question !== current.question || exercise.reference !== current.reference)) {
          throw new Error('题目已更改，旧练习可通过历史查看。');
        }
        exercise = current;
      }
      const selected = existing ? await describeAnchor(existing.anchor, allowed) : null;
      let selectedPreference = demoMode ? null : savedScopePreference;
      if (selectedPreference?.followLatest) {
        selectedPreference = { ...makeStoryScopePreference(allowed[0], allowed[0]), followLatest: true };
      }
      if (!demoMode && !selectedPreference && existing?.scope.kind === 'version' && allowed.includes(existing.scope.through)) {
        selectedPreference = { ...makeStoryScopePreference(existing.scope.through, existing.scope.through),
          followLatest: existing.scope.followLatest };
        await saveStoryScopePreference(account, selectedPreference);
      }
      const latest = latestStoryVersion(allowed);
      if (!active) return;
      setThread(existingId ?? newThreadId(randomUUID(), exercise));
      setPractice(exercise);
      setVersions(allowed);
      setAccess(localAccess);
      setBeforePosition(existing?.beforePosition ?? null);
      setThreadUpdatedAt(existing?.updatedAt ?? null);
      setScopePreference(selectedPreference);
      if (selectedPreference && !allowed.includes(selectedPreference.through)) {
        setError(`已记住的默认剧情范围 ${selectedPreference.through} 当前不可用，请手动选择一个可用版本。`);
      }
      if (existing) {
        setTurns(existing.turns);
        setScope(demoMode && existing.scope.kind === 'attached' && !existing.anchor
          ? { kind: 'version', through: allowed[0] } : existing.scope);
        setAnchor(selected);
        if (existing.anchor && !selected) setError('原会话中的引用已不可用，请重新选择一条对白。');
        if (existing.scope.kind === 'version' && !allowed.includes(existing.scope.through)) {
          setError(`当前对话使用的剧情范围 ${existing.scope.through} 已不可用，请重新选择版本范围。`);
          setPanel('scope');
        }
        scrollToLatest.current = true;
      } else if (demoMode) {
        setScope({ kind: 'version', through: allowed[0] });
      } else if (selectedPreference?.through) {
        if (allowed.includes(selectedPreference.through)) {
          setScope(defaultStoryScope(selectedPreference, allowed));
        } else {
          setError(`已记住的剧情范围 ${selectedPreference.through} 当前不可用，请手动选择一个可用版本。`);
        }
      }
      if (!demoMode && latest && selectedPreference && allowed.includes(selectedPreference.through)
        && !(existing?.scope.kind === 'version' && !allowed.includes(existing.scope.through))) {
        if (pendingStoryScopeUpdate(allowed, selectedPreference)) setPanel('scope-update');
      }
    })().catch(error => {
      if (active) setError(reportStoryUiError(error, practiceQuest || practiceQuestion
        ? '暂时无法打开这道题，请重试或从任务页重新进入。' : '暂时无法读取 AI 对话，请重试。'));
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [account, demoMode, loadRevision, practiceQuest, practiceQuestion, conversation]);

  useFocusEffect(useCallback(() => {
    if (loading || !access) return;
    const params = conversationParams(thread, threadUpdatedAt !== null, practice);
    if (route.conversation !== params.conversation || route.practiceQuest !== params.practiceQuest
      || route.practiceQuestion !== params.practiceQuestion) router.setParams(params);
  }, [access, loading, practice, route.conversation, route.practiceQuest, route.practiceQuestion, router, thread, threadUpdatedAt]));

  useEffect(() => {
    if (!versions.length || practice) return;
    let active = true;
    setRecentError('');
    void (async () => {
      const played = (await readAccountQuestPlaybackHistory(account)).filter(item => item.version && versions.includes(item.version));
      const records = [...reading.records.values()];
      const lastRead = records.flatMap(entry => {
        const itemId = entry.reader?.itemId;
        const readAt = entry.lastReadAt ?? (entry.mode === 'read' ? entry.updatedAt : undefined);
        return itemId && readAt !== undefined ? [{ questId: Number(entry.id), itemId, readAt }] : [];
      }).sort((a, b) => b.readAt - a.readAt);
      const lastListen = records.filter(entry => entry.mode === 'listen' && entry.audio?.itemId).sort((a, b) => b.updatedAt - a.updatedAt);
      const listened: StoryAnchor[] = played.map(entry => ({ questId: entry.questId!, itemId: entry.itemId!, origin: 'listen' }));
      const read: StoryAnchor[] = lastRead.map(({ questId, itemId }) => ({ questId, itemId, origin: 'read' }));
      const listenProgress: StoryAnchor[] = lastListen.map(entry => ({ questId: Number(entry.id), itemId: entry.audio!.itemId!, origin: 'listen' }));
      const firstAvailable = async (entries: StoryAnchor[]) => {
        for (const item of entries.slice(0, 5)) {
          if (!active) break;
          const candidate = await describeAnchor(item, versions);
          if (candidate) return candidate;
        }
        return null;
      };
      const choices = await Promise.all([
        firstAvailable(listened).then(item => item ?? firstAvailable(listenProgress)),
        firstAvailable(read),
      ]);
      if (active) setRecent(choices.filter((entry): entry is Recent => entry !== null));
    })().catch(error => { if (active) setRecentError(reportStoryUiError(error, '读取最近听读记录失败。')); });
    return () => { active = false; };
  }, [account, reading.records, versions, practice]);

  const showPanel = (next: Panel) => { setPanelError(''); setPanel(next); };
  const openHistory = () => showPanel('history');

  function startNew(exercise?: ReadingPracticeContext) {
    setThread(newThreadId(randomUUID(), exercise));
    setThreadUpdatedAt(null);
    setPractice(exercise);
    setTurns([]);
    setBeforePosition(null);
    scrollToLatest.current = false;
    setAnchor(null);
    let nextError = '';
    if (demoMode && versions.length === 1) {
      setScope({ kind: 'version', through: versions[0] });
    } else if (!demoMode && scopePreference) {
      if (versions.includes(scopePreference.through)) setScope(defaultStoryScope(scopePreference, versions));
      else {
        setScope(ATTACHED);
        nextError = `已记住的剧情范围 ${scopePreference.through} 当前不可用，请手动选择一个可用版本。`;
      }
    } else {
      setScope(ATTACHED);
    }
    setQuestion('');
    setPanel(null);
    setError(nextError);
  }

  async function openThread(id: string) {
    setChanging(true);
    setPanelError('');
    try {
      const record = await readStoryThread(account, id);
      record.scope = resolveStoryScope(record.scope, versions);
      const selected = await describeAnchor(record.anchor, versions);
      const unavailableScope = record.scope.kind === 'version' && !versions.includes(record.scope.through);
      setThread(id);
      setThreadUpdatedAt(record.updatedAt);
      setTurns(record.turns);
      setBeforePosition(record.beforePosition);
      setPractice(record.turns[0]?.practice);
      setScope(demoMode && record.scope.kind === 'attached' && !record.anchor
        ? { kind: 'version', through: versions[0] } : record.scope);
      setAnchor(selected);
      if (id !== thread) setQuestion('');
      setPanel(unavailableScope ? 'scope' : null);
      setError(unavailableScope
        ? `当前对话使用的剧情范围 ${record.scope.kind === 'version' ? record.scope.through : ''} 已不可用，请重新选择版本范围。`
        : record.anchor && !selected ? '原引用已不可用，请重新选择一条对白。' : '');
      scrollToLatest.current = true;
    } catch (error) {
      setPanelError(reportStoryUiError(error, '打开历史对话失败。'));
    } finally { setChanging(false); }
  }

  async function loadOlder() {
    if (beforePosition === null || threadUpdatedAt === null || changing || loadingOlder) return;
    setChanging(true);
    setLoadingOlder(true);
    setError('');
    try {
      const page = await readStoryThread(account, thread, { beforePosition, expectedUpdatedAt: threadUpdatedAt });
      setBeforePosition(page.beforePosition);
      setTurns(current => [...page.turns, ...current]);
    } catch (error) {
      setError(reportStoryUiError(error, '无法读取更早的消息，请重试。'));
    } finally {
      setLoadingOlder(false);
      setChanging(false);
    }
  }

  async function acknowledgeScopeUpdate(updateToLatest: boolean) {
    const update = pendingStoryScopeUpdate(versions, scopePreference);
    if (!update || demoMode || !scopePreference) return;
    setChanging(true);
    setPanelError('');
    const next = makeStoryScopePreference(updateToLatest ? update.latest : update.through, update.latest);
    try {
      await saveStoryScopePreference(account, next);
      setScopePreference(next);
      if (updateToLatest && !turns.length && scope.kind === 'version' && scope.through === update.through) {
        setScope({ kind: 'version', through: update.latest });
      }
      setPanel(null);
    } catch (error) {
      setPanelError(reportStoryUiError(error, '保存剧情范围失败，请重试。'));
    } finally { setChanging(false); }
  }

  async function selectScope(version: string | null) {
    const latest = latestStoryVersion(versions);
    if (!latest) { setPanelError('没有可用的剧情版本，请检查本地内容。'); return; }
    setChanging(true);
    setPanelError('');
    const through = version ?? latest;
    const next: StoryScopePreference = {
      ...makeStoryScopePreference(through, latest), ...(version === null && { followLatest: true }),
    };
    const nextScope = defaultStoryScope(next, versions);
    const nextAnchor = anchor && versions.indexOf(anchor.version) < versions.indexOf(through) ? null : anchor;
    try {
      const revision = await saveStoryScopePreference(account, next, threadUpdatedAt === null ? undefined : {
        id: thread, updatedAt: threadUpdatedAt, scope: nextScope, anchor: nextAnchor?.anchor ?? null,
      });
      setThreadUpdatedAt(revision);
      setScopePreference(next);
      setAnchor(nextAnchor);
      setScope(nextScope);
      setPanel(null);
      setError('');
    } catch (error) {
      setPanelError(reportStoryUiError(error, '保存剧情范围失败，请重试。'));
    } finally { setChanging(false); }
  }

  function selectAnchor(item: Recent | null) {
    setAnchor(item);
    if (item) setScope(ATTACHED);
    else if (demoMode && versions.length === 1) setScope({ kind: 'version', through: versions[0] });
    setPanel(null);
  }

  return {
    account, access, thread, threadUpdatedAt, setThreadUpdatedAt, turns, setTurns, beforePosition, loadOlder, loadingOlder,
    openHistory, openThread, startNew, followReply, scrollToLatest, anchor, selectAnchor, recent, recentError, demoMode,
    scope, setScope, scopePreference, selectScope, versions, acknowledgeScopeUpdate, practice,
    panel, setPanel, panelError, setPanelError, showPanel, question, setQuestion, changing, setChanging,
    loading, error, setError, retryLoad: () => setLoadRevision(value => value + 1),
    hasLink: Boolean(conversation || practiceQuest || practiceQuestion),
  };
}
