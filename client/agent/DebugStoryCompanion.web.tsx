import { useCallback, useEffect, useRef, useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { ActivityIndicator, FlatList, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { storyCitationText } from './story-retrieval';
import { randomUUID } from 'expo-crypto';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppTheme, useThemeStyles } from '../components/AppThemeProvider';
import { useReadingProgress } from '../hooks/useReadingProgress';
import { useSafeBack } from '../hooks/useSafeBack';
import { retryReadingProgress } from '../lib/reading-progress';
import { DeepSeekCredentialError, DeepSeekRequestError, MAX_DIALOGUE_AI_QUESTION, dialogueAiProvider, readDialogueAiSettings } from './browser-debug-dialogue-ai.web';
import { createFailedStoryTurn, createPendingStoryTurn, formatStoryTurnCacheStatus, formatStoryTurnUsage, isStoryTurnComplete, runStoryTurn, storyTurnDiagnostics, type StoryAccess, type StoryAnchor, type StoryScope, type StorySource, type StoryTurn } from './browser-debug-story-agent.web';
import { LegacyDatabaseBusyError } from '../lib/web-sqlite';
import { appendStoryTurn, assertStoryThreadCurrent, StoryHistoryConflictError, StoryPreferenceConflictError, listStoryThreads, readStoryMemory, readStoryPreference, readStoryScopePreference, readStoryThread, removeStoryThread, saveStoryPreference, saveStoryScopePreference, type StoryThread } from './browser-story-history.web';
import { BrowserStoryMemoryPanel } from './BrowserStoryMemoryPanel.web';
import { AnswerText } from './AnswerText.web';
import { conversationParams, newThreadId, practiceLabel, practiceTarget, StoryLinkError, storyThreadTitle, threadForRoute } from './reading-conversations';
import { readPracticeContext } from './reading-question-bank.web';
import { readingTutorLanguage, type ReadingPracticeContext } from './reading-tutor';
import { storyReplyLanguage } from './story-language';
import { storyFailureMessage, type StoryFailureKind } from './story-failure';
import { readStoryMemoryCommand, type StoryMemoryCommand } from './story-memory';
import { latestStoryVersion, makeStoryScopePreference, pendingStoryScopeUpdate, sortStoryVersionsNewestFirst, type StoryScopePreference } from './story-scope';
import { createQuestOpenRequestId } from '../lib/navigation';
import { readAccountQuestPlaybackHistory } from './browser-story-playback.web';
import { getQuestOfflineStatus, readLocalQuestDetail, readLocalQuestVersions } from '../lib/quest-content-store.web';
import { readStudyPreferencesCache } from '../lib/study-preferences-cache';
import { publicClientConfig } from '../lib/public-client-config';
import { restoreAuthentication } from '../lib/api';
import { borderRadius, spacing, type ThemePalette } from '../theme';

const ATTACHED: StoryScope = { kind: 'attached' };
type Panel = 'history' | 'scope' | 'scope-update' | 'preference';
type Recent = { anchor: StoryAnchor; title: string; version: string };
type PendingSave = {
  thread: string;
  expectedUpdatedAt: number | null;
  id: string;
  turn: StoryTurn;
  threadScope: StoryScope;
  threadAnchor: StoryAnchor | null;
};

function reportStoryUiError(error: unknown, message: string) {
  console.warn('[story-companion]', error);
  if (error instanceof StoryLinkError || error instanceof StoryHistoryConflictError || error instanceof StoryPreferenceConflictError) return error.message;
  if (error instanceof LegacyDatabaseBusyError) return '旧版页面还在使用本机记录，请刷新或关闭其他预览页后重试。';
  return message;
}

function replaceTurn(turns: StoryTurn[], next: StoryTurn) {
  const index = turns.findIndex(turn => turn.id === next.id);
  if (index < 0) return [...turns, next];
  return turns.map((turn, current) => current === index ? next : turn);
}

function formatTurnTime(timestamp?: number) {
  return Number.isFinite(timestamp) && timestamp
    ? new Date(timestamp).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) : '历史记录';
}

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

async function describeAnchor(anchor: StoryAnchor | null, versions: string[]): Promise<Recent | null> {
  if (!anchor) return null;
  const quest = await readLocalQuestDetail(anchor.questId);
  if (!quest || !versions.includes(quest.version) || !quest.dialogue.some(line => String(line.id) === anchor.itemId)) return null;
  return { anchor, title: quest.title.zh || quest.title.en, version: quest.version };
}

const originLabel = { listen: '接着聊上次听的', read: '接着聊上次读的', dialogue: '当前对白' } as const;
const toolNames: Record<string, string> = {
  reading_tutor: '英语表达辅导', plan_search: '分析关键词', search_dialogue: '搜索本地剧情', read_dialogue_context: '展开原文',
  validate_citations: '校验出处引用', compose: '整理本轮回答',
  model_format_retry: '修正模型输出格式', model_cache: '本机模型缓存',
  saved_memory: '本轮使用的跨会话记忆', read_named_tasks: '读取点名任务和相邻剧情',
  research: '判断是否需要补查', request_model: '请求模型', turn_failure: '本轮异常',
};
const englishToolNames: Record<string, string> = {
  reading_tutor: 'Review English', plan_search: 'Plan local search', search_dialogue: 'Search local quests', read_dialogue_context: 'Read source passage',
  validate_citations: 'Verify citations', compose: 'Prepare answer',
  model_format_retry: 'Retry response validation', model_cache: 'Reuse local response',
  saved_memory: 'Load saved preferences', read_named_tasks: 'Read named and neighboring quests',
  research: 'Check for missing evidence', request_model: 'Request model', turn_failure: 'Turn error',
};
function storyToolName(name: string, english: boolean) {
  return (english ? englishToolNames : toolNames)[name] ?? name;
}

function storyToolSummary(tool: StoryTurn['tools'][number], english: boolean) {
  if (tool.status === 'error' || tool.name === 'model_format_retry') return '';
  try {
    const result = JSON.parse(tool.output);
    if (tool.name === 'read_named_tasks' && Array.isArray(result)) return result.map(task => task.title).join(' · ');
    if (tool.name === 'saved_memory') return [result.interest, result.english].flat().filter(Boolean).join(' · ');
    const keywords = Array.isArray(result.keywords) ? result.keywords.join(' · ') : '';
    if (Array.isArray(result.passages)) {
      const titles = [...new Set<string>(result.passages.flatMap((entry: { task?: StorySource; lines?: StorySource[] }) => {
        const source = entry.task ?? entry.lines?.[0];
        return source ? [source.title + ' (' + source.version + ')'] : [];
      }))];
      const matches = titles.length ? titles.join(' · ') : result.status === 'already_searched'
        ? (english ? 'Already searched' : '这些词已查过')
        : (english ? 'No passages found in scope' : '当前范围内无匹配片段');
      return [keywords, matches].filter(Boolean).join('\n');
    }
    if (english && tool.name === 'model_cache') return result.reused ? 'No new model request sent' : 'Could not save the local model response';
    return [result.error, result.warning, result.message].find((value): value is string => typeof value === 'string') ?? keywords;
  } catch { return ''; }
}

export function DebugStoryCompanion() {
  const reading = useReadingProgress();
  const [restoreAttempt, setRestoreAttempt] = useState(0);
  const [restoring, setRestoring] = useState(true);
  const [restoreError, setRestoreError] = useState('');
  const retryRestore = () => {
    setRestoreError('');
    setRestoring(true);
    setRestoreAttempt(attempt => attempt + 1);
  };
  useEffect(() => {
    let active = true;
    const restore = Platform.OS === 'web' && publicClientConfig.localMode
      ? restoreAuthentication()
      : Promise.resolve(true);
    void restore.catch(error => {
      if (active) setRestoreError(reportStoryUiError(error, '恢复本地账号失败。'));
    }).finally(() => {
      if (active) setRestoring(false);
    });
    return () => { active = false; };
  }, [restoreAttempt]);

  if (!reading.account && restoring) return <StoryRestoring />;
  if (!reading.account) return <StorySignedOut message={restoreError || undefined}
    onRetry={restoreError ? retryRestore : undefined} />;
  return <StoryWorkspace key={reading.account} account={reading.account} reading={reading} />;
}

function StoryRestoring() {
  const styles = useThemeStyles(createStyles);
  const insets = useSafeAreaInsets();
  return <View style={[styles.screen, styles.restoreScreen, { paddingTop: insets.top }]}>
    <ActivityIndicator accessibilityLabel="正在恢复本地账号" />
    <Text style={styles.notice}>正在恢复本地账号…</Text>
  </View>;
}

function StorySignedOut({ message, onRetry }: { message?: string; onRetry?: () => void }) {
  const styles = useThemeStyles(createStyles);
  const insets = useSafeAreaInsets();
  const back = useSafeBack(undefined, '/quests');
  return <View style={[styles.screen, { paddingTop: insets.top }]}>
    <View style={styles.header}><Pressable onPress={back} style={styles.control}><Text style={styles.link}>返回</Text></Pressable><Text style={styles.title}>AI</Text></View>
    <Text style={styles.notice}>{message || '请登录后使用 AI，会话保存在本机对应账号下。'}</Text>
    {onRetry ? <Pressable accessibilityRole="button" onPress={onRetry} style={styles.control}><Text style={styles.link}>重试</Text></Pressable> : null}
  </View>;
}

function StoryWorkspace({ account, reading }: { account: string; reading: ReturnType<typeof useReadingProgress> }) {
  const router = useRouter();
  const route = useLocalSearchParams<{ practiceQuest?: string; practiceQuestion?: string; conversation?: string }>();
  // The URL selects the initial thread. Updating the active screen's params must
  // not restart loading and overwrite the learner's draft or an in-flight reply.
  const [{ practiceQuest, practiceQuestion, conversation }] = useState(route);
  const [practice, setPractice] = useState<ReadingPracticeContext>();
  const insets = useSafeAreaInsets();
  const styles = useThemeStyles(createStyles);
  const { colors } = useAppTheme();
  const [panel, setPanel] = useState<Panel | null>(null);
  const [trace, setTrace] = useState<{
    turn: StoryTurn;
    kind: 'tools' | 'context' | 'sources';
    sourceIndex?: number;
  } | null>(null);
  const [preference, setPreference] = useState('');
  const [preferenceDraft, setPreferenceDraft] = useState('');
  const [editingPreference, setEditingPreference] = useState(false);
  const [memoryCommand, setMemoryCommand] = useState<StoryMemoryCommand | null>(null);
  const [threads, setThreads] = useState<StoryThread[]>([]);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [thread, setThread] = useState(randomUUID);
  // The displayed snapshot is independent of the latest history list in other tabs.
  const [threadUpdatedAt, setThreadUpdatedAt] = useState<number | null>(null);
  const [saveConflict, setSaveConflict] = useState(false);
  const [turns, setTurns] = useState<StoryTurn[]>([]);
  const [scope, setScope] = useState<StoryScope>(ATTACHED);
  const [scopePreference, setScopePreference] = useState<StoryScopePreference | null>(null);
  const [access, setAccess] = useState<StoryAccess | null>(null);
  const [versions, setVersions] = useState<string[]>([]);
  const [anchor, setAnchor] = useState<Recent | null>(null);
  const [recent, setRecent] = useState<Recent[]>([]);
  const [recentError, setRecentError] = useState('');
  const [retryingProgress, setRetryingProgress] = useState(false);
  const [loading, setLoading] = useState(true);
  const [changing, setChanging] = useState(false);
  const [loadRevision, setLoadRevision] = useState(0);
  const [question, setQuestion] = useState('');
  const [pendingQuestion, setPendingQuestion] = useState('');
  const [step, setStep] = useState('');
  const [error, setError] = useState('');
  const [panelError, setPanelError] = useState('');
  const [unsaved, setUnsaved] = useState<PendingSave | null>(null);
  const request = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  const list = useRef<FlatList<StoryTurn>>(null);
  const scrollToLatest = useRef(false);
  const followReply = useRef(false);
  const back = useSafeBack(undefined, '/quests');
  const demoMode = Platform.OS === 'web' && publicClientConfig.localMode;

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useFocusEffect(useCallback(() => () => {
    request.current?.abort();
  }, []));

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    void (async () => {
      const [localAccess, history, savedScopePreference] = await Promise.all([
        readLocalAccess(account), listStoryThreads(account), readStoryScopePreference(account),
      ]);
      const allowed = sortStoryVersionsNewestFirst((await readLocalQuestVersions(localAccess)).map(entry => entry.version));
      if (!allowed.length) throw new Error('没有可用的本地剧情版本，请检查内容索引与任务正文是否来自同一内容包。');
      if (demoMode && allowed.length !== 1) {
        throw new Error(`演示内容应当只有一个剧情范围，当前读取到 ${allowed.length} 个；请检查本地内容包。`);
      }
      const target = practiceTarget(practiceQuest, practiceQuestion);
      const existingId = threadForRoute(history, target, conversation);
      const existing = existingId ? await readStoryThread(account, existingId) : null;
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
      if (!demoMode && !selectedPreference && existing?.scope.kind === 'version' && allowed.includes(existing.scope.through)) {
        selectedPreference = makeStoryScopePreference(existing.scope.through, existing.scope.through);
        await saveStoryScopePreference(account, selectedPreference);
      }
      const latest = latestStoryVersion(allowed);
      if (!active) return;
      setThread(existingId ?? newThreadId(randomUUID(), exercise));
      setPractice(exercise);
      setVersions(allowed);
      setAccess(localAccess);
      setThreads(history);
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
          setScope({ kind: 'version', through: selectedPreference.through });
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

  const busy = loading || changing || !!pendingQuestion;
  const scopeLabel = scope.kind === 'version' ? `截至 ${scope.through}` : anchor ? '仅所选任务' : '尚未选择剧情范围';

  function startNew(exercise?: ReadingPracticeContext) {
    setThread(newThreadId(randomUUID(), exercise));
    setThreadUpdatedAt(null);
    setPractice(exercise);
    setTurns([]);
    setAnchor(null);
    let nextError = '';
    if (demoMode && versions.length === 1) {
      setScope({ kind: 'version', through: versions[0] });
    } else if (!demoMode && scopePreference) {
      if (versions.includes(scopePreference.through)) setScope({ kind: 'version', through: scopePreference.through });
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

  async function openHistory() {
    if (busy || !access) return;
    setChanging(true);
    try {
      // A second tab may have saved or deleted a conversation since this page opened.
      const current = await listStoryThreads(account);
      if (!mounted.current) return;
      setThreads(current);
      showPanel('history');
    } catch (error) {
      if (mounted.current) setError(reportStoryUiError(error, '暂时无法读取对话列表，请重新打开历史。'));
    } finally {
      if (mounted.current) setChanging(false);
    }
  }

  async function openThread(id: string) {
    setChanging(true);
    setPanelError('');
    try {
      const record = await readStoryThread(account, id);
      const selected = await describeAnchor(record.anchor, versions);
      const unavailableScope = record.scope.kind === 'version' && !versions.includes(record.scope.through);
      setThread(id);
      setThreadUpdatedAt(record.updatedAt);
      setTurns(record.turns);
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

  async function deleteThread({ id, updatedAt }: StoryThread) {
    if (changing || confirmDeleteId !== id) return;
    setChanging(true);
    setPanelError('');
    try {
      await removeStoryThread(account, id, updatedAt);
      setThreads(current => current.filter(item => item.id !== id));
      setConfirmDeleteId(null);
      if (id === thread) startNew();
    } catch (error) {
      setPanelError(reportStoryUiError(error, '删除对话失败。'));
    } finally {
      setChanging(false);
    }
  }

  async function saveTurn(draft: PendingSave) {
    const updatedAt = await appendStoryTurn(account, draft.thread, draft.id, draft.threadScope, draft.threadAnchor,
      draft.turn, draft.expectedUpdatedAt);
    if (!mounted.current) return;
    setThreadUpdatedAt(updatedAt);
    setSaveConflict(false);
    setThreads(current => [
      { id: draft.thread, title: current.find(item => item.id === draft.thread)?.title ?? storyThreadTitle(draft.turn), updatedAt },
      ...current.filter(item => item.id !== draft.thread),
    ]);
    setUnsaved(null);
  }

  async function showAndSaveTurn(draft: PendingSave) {
    if (mounted.current) {
      scrollToLatest.current = followReply.current;
      setTurns(current => replaceTurn(current, draft.turn));
    }
    try {
      await saveTurn(draft);
    } catch (error) {
      if (!mounted.current) return;
      setSaveConflict(error instanceof StoryHistoryConflictError);
      setUnsaved(draft);
      setError(reportStoryUiError(error, draft.turn.status === 'failed'
        ? '这轮对话未能保存，请重试保存。' : '回答已生成，但未能保存。请重试保存。'));
    }
  }

  async function performTurn(draft: PendingSave, settings: NonNullable<Awaited<ReturnType<typeof readDialogueAiSettings>>>, previous: StoryTurn[], controller: AbortController) {
    const questionText = draft.turn.question;
    const exercise = draft.turn.practice;
    const language = exercise ? readingTutorLanguage(questionText) : storyReplyLanguage(questionText);
    const english = language === 'en';
    const turnScope = draft.turn.scope ?? draft.threadScope;
    const turnAnchor = draft.turn.anchor ?? null;
    const createdAt = draft.turn.createdAt ?? Date.now();
    let timedOut = false;
    const timeout = setTimeout(() => { timedOut = true; controller.abort(); }, 90_000);
    setError('');
    setPendingQuestion(questionText);
    setStep(exercise ? (english ? 'Reviewing your answer…' : '正在阅读你的回答…')
      : (english ? 'Planning the search…' : '正在分析问题…'));
    const pending: StoryTurn = { ...draft.turn, language, provider: dialogueAiProvider(settings), status: 'pending', error: undefined, updatedAt: Date.now() };
    // A retry updates the original bubble. Stay there if newer turns follow it.
    followReply.current = !turns.some(turn => turn.id === draft.id) || turns.at(-1)?.id === draft.id;
    scrollToLatest.current = followReply.current;
    setTurns(current => replaceTurn(current, pending));
    try {
      const memory = await readStoryMemory(account);
      const currentPreference = memory.enabled && !exercise ? await readStoryPreference(account) : undefined;
      const turn = await runStoryTurn({
        access: access!, settings, question: questionText, scope: turnScope, anchor: turnAnchor, previous, memory,
        practice: exercise, preference: currentPreference,
        signal: controller.signal, turnId: draft.id, createdAt,
        onStep: name => {
          if (mounted.current && request.current === controller && !controller.signal.aborted) setStep(storyToolName(name, english) + '…');
        },
        onProgress: progress => {
          if (mounted.current && request.current === controller && !controller.signal.aborted) {
            setTurns(current => replaceTurn(current, { ...pending, ...progress }));
          }
        },
      });
      if (controller.signal.aborted) throw new Error('本轮已停止或请求中断，可重试。');
      await showAndSaveTurn({ ...draft, turn });
    } catch (error) {
      const failureKind: StoryFailureKind = timedOut ? 'timeout' : controller.signal.aborted ? 'stopped'
        : error instanceof DeepSeekCredentialError ? 'credential'
          : error instanceof DeepSeekRequestError ? error.kind : 'unknown';
      const detail = error instanceof Error ? error.message : String(error);
      const diagnostics = storyTurnDiagnostics(error);
      const failedTurn = { ...createFailedStoryTurn({
        id: draft.id, question: questionText, scope: turnScope, anchor: turnAnchor, error: detail,
        model: settings.model, createdAt, practice: exercise, diagnostics: {
          provider: dialogueAiProvider(settings), ...diagnostics,
          tools: diagnostics?.tools?.some(tool => tool.status === 'error') ? diagnostics.tools
            : [...(diagnostics?.tools ?? []), { name: 'turn_failure', status: 'error', input: '{}', output: JSON.stringify({ error: detail }) }],
        },
      }), language, failureKind };
      await showAndSaveTurn({ ...draft, turn: failedTurn });
    } finally {
      clearTimeout(timeout);
      if (mounted.current) setPendingQuestion('');
    }
  }

  async function send() {
    const prompt = question.trim();
    if (busy || request.current || !prompt || !access || unsaved) return;
    const command = practice ? null : readStoryMemoryCommand(prompt);
    if (command) {
      openPreferences(command);
      setQuestion('');
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    setChanging(true);
    try {
      let settings;
      try {
        settings = await readDialogueAiSettings();
      } catch {
        if (!controller.signal.aborted) router.push({ pathname: '/ai-settings', params: { section: 'dialogue' } });
        return;
      }
      if (controller.signal.aborted) return;
      if (!settings) {
        router.push({ pathname: '/ai-settings', params: { section: 'dialogue' } });
        return;
      }
      let turnScope = scope;
      if (turnScope.kind === 'attached' && !anchor && demoMode && versions.length === 1) {
        turnScope = { kind: 'version', through: versions[0] };
        setScope(turnScope);
      }
      if (turnScope.kind === 'attached' && !anchor) {
        setError('请选择最近听读的对白，或在「剧情范围」确认一个版本。');
        setPanelError('');
        setPanel('scope');
        return;
      }
      await assertStoryThreadCurrent(account, thread, threadUpdatedAt);
      if (controller.signal.aborted) return;
      setChanging(false);
      setQuestion('');
      const id = randomUUID();
      const createdAt = Date.now();
      const turn = createPendingStoryTurn({ id, question: prompt, scope: turnScope, anchor: anchor?.anchor ?? null, model: settings.model, createdAt, practice });
      await performTurn({ thread, expectedUpdatedAt: threadUpdatedAt, id, turn, threadScope: turnScope, threadAnchor: anchor?.anchor ?? null },
        settings, turns.filter(isStoryTurnComplete), controller);
    } catch (error) {
      if (error instanceof DeepSeekCredentialError) router.push({ pathname: '/ai-settings', params: { section: 'dialogue', edit: '1' } });
      else setError(reportStoryUiError(error, '本轮对话失败，请重试。'));
    } finally {
      if (request.current === controller) {
        request.current = null;
        if (mounted.current) { setChanging(false); setPendingQuestion(''); }
      }
    }
  }

  async function retryTurn(turn: StoryTurn) {
    if (busy || request.current || !access || unsaved) return;
    const controller = new AbortController();
    request.current = controller;
    setChanging(true);
    const turnScope = turn.scope ?? scope;
    const turnAnchor = turn.anchor === undefined && turn.anchorItemId === anchor?.anchor.itemId ? anchor?.anchor ?? null : turn.anchor ?? null;
    try {
      const selectedAnchor = await describeAnchor(turnAnchor, versions);
      if (controller.signal.aborted) return;
      if (turnScope.kind === 'attached' && !selectedAnchor) {
        setError('这条失败消息的原剧情引用已不可用，请重新选择对白后再试。');
        return;
      }
      let settings;
      try { settings = await readDialogueAiSettings(); }
      catch {
        if (!controller.signal.aborted) router.push({ pathname: '/ai-settings', params: { section: 'dialogue' } });
        return;
      }
      if (controller.signal.aborted) return;
      if (!settings) { router.push({ pathname: '/ai-settings', params: { section: 'dialogue' } }); return; }
      const index = turns.findIndex(item => item.id === turn.id);
      if (index < 0) { setError('找不到要重试的消息，请重新打开这条对话。'); return; }
      await assertStoryThreadCurrent(account, thread, threadUpdatedAt);
      if (controller.signal.aborted) return;
      const id = turn.id || randomUUID();
      const createdAt = turn.createdAt ?? Date.now();
      const pending = createPendingStoryTurn({ id, question: turn.question, scope: turnScope, anchor: turnAnchor, model: settings.model, createdAt, practice: turn.practice });
      setChanging(false);
      await performTurn({ thread, expectedUpdatedAt: threadUpdatedAt, id, turn: pending, threadScope: scope, threadAnchor: anchor?.anchor ?? null }, settings,
        turns.slice(0, index).filter(isStoryTurnComplete), controller);
    } catch (error) {
      if (!controller.signal.aborted) setError(reportStoryUiError(error, '重试失败，请稍后再试。'));
    } finally {
      if (request.current === controller) {
        request.current = null;
        if (mounted.current) { setChanging(false); setPendingQuestion(''); }
      }
    }
  }

  function openSource(source: StorySource, english: boolean) {
    router.push({ pathname: '/quests', params: {
      questId: String(source.questId), questVersion: source.version,
      ...(source.itemId ? { itemId: source.itemId, section: source.taskField?.field === 'step' ? 'steps' : 'dialogue' } : {}),
      openRequestId: createQuestOpenRequestId(),
      ...(english ? { citationLanguage: 'en' } : {}),
    } });
  }

  function action(label: string, onPress: () => void, primary = false, disabled = false) {
    return <Pressable accessibilityRole="button" onPress={onPress} disabled={disabled}
      style={[styles.control, primary && styles.primary, disabled && styles.disabled]}>
      <Text style={primary ? styles.primaryText : styles.link}>{label}</Text>
    </Pressable>;
  }

  const showPanel = (next: Panel) => { setPanelError(''); setConfirmDeleteId(null); setPanel(next); };
  function openPreferences(command: StoryMemoryCommand | null = null) {
    setMemoryCommand(command);
    setPreferenceDraft('');
    setEditingPreference(false);
    showPanel('preference');
  }
  async function editPreference() {
    setChanging(true);
    setPanelError('');
    try {
      const value = await readStoryPreference(account);
      setPreference(value);
      setPreferenceDraft(value);
      setEditingPreference(true);
    } catch (error) {
      setPanelError(reportStoryUiError(error, '读取通用对话偏好失败，请重试。'));
    } finally {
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
  const retryProgress = () => {
    setRetryingProgress(true);
    void retryReadingProgress().catch(() => undefined).finally(() => setRetryingProgress(false));
  };
  const empty = <View style={styles.welcome}>
    <Text style={styles.title}>最近对哪段剧情感兴趣？</Text>
    <Text style={styles.hint}>{demoMode ? '选一条最近的对白继续聊，也可以直接提问。' : '选一条最近的对白继续聊，或先确认跨任务检索的范围。'}</Text>
    {recent.map(item => <Pressable accessibilityRole="button" key={item.anchor.origin} style={styles.card} onPress={() => {
      setScope(ATTACHED);
      setAnchor(item);
      if (!question.trim()) setQuestion('从这段剧情里挑一句日常能用的英语，带我练一下。');
    }}>
      <Text style={styles.link}>{originLabel[item.anchor.origin]}</Text><Text style={styles.body}>{item.title}</Text>
    </Pressable>)}
    {recentError ? <Text style={styles.error}>{recentError}</Text> : null}
    {reading.error ? <View style={styles.readingWarning}>
      <Text style={[styles.error, styles.flex]}>暂时无法读取听读记录，请重试。</Text>
      {action(retryingProgress ? '正在重试…' : '重试读取', retryProgress, false, retryingProgress)}
    </View> : null}
    {!demoMode ? action('设置剧情范围', () => showPanel('scope')) : null}
  </View>;

  const traceTurn = trace && (turns.find(item => item.id && item.id === trace.turn.id) ?? trace.turn);
  const traceEnglish = traceTurn ? (traceTurn.language ?? storyReplyLanguage(traceTurn.question)) === 'en' : false;
  const traceSources = traceTurn?.sources ?? (traceTurn?.source ? [traceTurn.source] : []);
  const traceTitle = trace?.kind === 'sources' ? (traceEnglish ? 'Sources' : '剧情出处')
    : trace?.kind === 'tools' ? (traceEnglish ? 'Activity' : '处理过程')
      : (traceEnglish ? 'Model context' : '本轮上下文');

  return <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={[styles.screen, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
    <View style={styles.header}>
      <View style={styles.headerContent}>
        {action('返回', back)}
        <Text accessibilityRole="header" style={styles.title}>AI</Text>
        {action('历史', () => void openHistory(), false, busy || !access || !!unsaved)}
        {action('＋新对话', () => startNew(), false, busy || !access || !!unsaved)}
      </View>
    </View>
    <View style={styles.toolbar}>
      <View style={styles.toolbarContent}>
        {practice ? <Pressable accessibilityRole="button" accessibilityLabel={'回看题目 · ' + practiceLabel(practice)}
          style={[styles.flex, styles.promptLink]} onPress={() => {
            followReply.current = false;
            scrollToLatest.current = false;
            list.current?.scrollToOffset({ offset: 0, animated: true });
          }}>
          <Text numberOfLines={1} style={[styles.link, { flexShrink: 1 }]}>{practiceLabel(practice)}</Text>
          <Ionicons name="arrow-up" size={14} color={colors.primaryDark} />
        </Pressable> : null}
        {practice && turns.length ? action('再练一次', () => startNew(practice), false, busy || !!unsaved) : null}
        {!demoMode ? action(`剧情范围 · ${scopeLabel}`, () => showPanel('scope'), false, busy || !access || !!unsaved) : null}
        {action('偏好', () => openPreferences(), false, busy || !access)}
      </View>
    </View>
    {loading ? <ActivityIndicator color={colors.primary} style={styles.loader} accessibilityLabel="正在读取对话" /> : <FlatList
      ref={list} data={turns} keyExtractor={(_turn, i) => String(i)} style={styles.list} contentContainerStyle={styles.timeline}
      keyboardShouldPersistTaps="handled"
      ListHeaderComponent={practice ? <PracticePrompt key={thread} item={practice} answered={turns.some(isStoryTurnComplete)} /> : null}
      ListEmptyComponent={pendingQuestion || practice || !access ? null : empty}
      onScroll={({ nativeEvent: { contentOffset, contentSize, layoutMeasurement } }) => {
        if (pendingQuestion) followReply.current = contentSize.height - layoutMeasurement.height - contentOffset.y <= 2;
      }}
      onContentSizeChange={(_width, height) => {
        if (!scrollToLatest.current) return;
        scrollToLatest.current = false;
        // scrollToEnd estimates the final cell from its previous (pending) size.
        // Use the measured content, including padding. Web clamps to the actual end.
        list.current?.scrollToOffset({ offset: height, animated: false });
      }}
      renderItem={({ item }) => {
        const language = item.language ?? storyReplyLanguage(item.question);
        const english = language === 'en';
        const failureKind = item.failureKind ?? (/^(?:等待模型回复超时|DeepSeek 返回 HTTP (?:408|504)\b)/u.test(item.error ?? '') ? 'timeout'
          : /^本轮已停止/u.test(item.error ?? '') ? 'stopped'
            : /^DeepSeek 拒绝访问/u.test(item.error ?? '') ? 'credential' : 'unknown');
        const allSources = item.sources ?? (item.source ? [item.source] : []);
        const pending = item.status === 'pending';
        const failed = item.status === 'failed';
        const sourcesLabel = (english ? 'Sources' : '剧情出处') + ' (' + allSources.length + ')';
        return <View style={styles.turn}>
        <View style={styles.questionMeta}><Text style={styles.hint}>你</Text><Text style={styles.hint}>{formatTurnTime(item.createdAt)}</Text></View>
        <Text selectable style={styles.question}>{item.question}</Text>
        <View style={styles.assistant}>
          <View style={styles.assistantMeta}>
            <Ionicons aria-hidden name={item.status === 'failed' && failureKind !== 'stopped' ? 'alert-circle' : 'sparkles-outline'} size={17}
              color={item.status === 'failed' && failureKind !== 'stopped' ? colors.error : colors.primaryDark} />
            <Text style={styles.assistantLabel}>AI</Text>
            <Text style={styles.hint}>{formatTurnTime(item.updatedAt ?? item.createdAt)}</Text>
          </View>
          <View style={styles.row}>
            <Pressable accessibilityRole="button"
              accessibilityLabel={english ? 'Activity details' : '处理过程详情'}
              onPress={() => setTrace({ turn: item, kind: 'tools' })} style={styles.detailButton}>
              {pending ? <ActivityIndicator size="small" color={colors.primary} />
                : <Ionicons aria-hidden name="time-outline" size={15} color={colors.mutedForeground} />}
              <Text accessibilityLiveRegion={pending ? 'polite' : undefined} style={styles.detailText}>
                {pending ? step : (english ? 'Activity' : '处理过程')}
              </Text>
              <Ionicons aria-hidden name="chevron-forward" size={13} color={colors.mutedForeground} />
            </Pressable>
            {!pending && !failed && allSources.length > 0
              ? <Pressable accessibilityRole="button" accessibilityLabel={sourcesLabel}
                onPress={() => setTrace({ turn: item, kind: 'sources' })}
                style={styles.detailButton}>
                <Ionicons aria-hidden name="book-outline" size={15} color={colors.mutedForeground} />
                <Text style={styles.detailText}>{sourcesLabel}</Text>
                <Ionicons aria-hidden name="chevron-forward" size={13} color={colors.mutedForeground} />
              </Pressable> : null}
          </View>
          {item === unsaved?.turn ? <Text style={styles.error}>本轮消息尚未保存到本地历史。</Text> : null}
          {failed ? <>
            <Text accessibilityLiveRegion="polite" style={styles.answer}>{storyFailureMessage(failureKind, language)}</Text>
            <View style={styles.row}>
              {failureKind === 'credential' || failureKind === 'configuration' || failureKind === 'radeon-preview' || failureKind === 'radeon-model'
                ? action(english ? 'AI settings' : '检查 AI 设置', () => router.push('/ai-settings')) : null}
              {action(english ? 'Retry' : '重试', () => void retryTurn(item), true, busy || !!unsaved)}
            </View>
          </> : pending ? null : <AnswerText text={item.reply} sources={allSources} english={english} style={styles.answer}
            onSource={sourceIndex => setTrace({ turn: item, kind: 'sources', sourceIndex })} />}
        </View>
      </View>;
      }}
    />}
    {error ? <View style={styles.errorBar}><View style={styles.contentWidth}>
      <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text>
      {!access && !loading ? <View style={styles.row}>
        {action('重新读取', () => setLoadRevision(value => value + 1))}
        {conversation || practiceQuest || practiceQuestion
          ? action('回到 AI', () => router.replace('/story-companion')) : null}
      </View> : null}
      {unsaved && saveConflict ? <>
        <Text style={styles.hint}>本轮仅在此页显示。返回历史将放弃本轮未保存的内容。</Text>
        {action('放弃本轮并返回历史', () => {
          setUnsaved(null);
          setSaveConflict(false);
          startNew();
          void openHistory();
        }, false, busy)}
      </> : unsaved ? action('重试保存', () => {
        setChanging(true);
        void saveTurn(unsaved).then(() => setError('')).catch(error => {
          setSaveConflict(error instanceof StoryHistoryConflictError);
          setError(reportStoryUiError(error, '保存失败，仍可重试。'));
        }).finally(() => setChanging(false));
      }, false, busy) : null}
    </View></View> : null}
    {anchor ? <View style={styles.anchor}><View style={[styles.contentWidth, styles.anchorContent]}>
      <Text style={[styles.hint, styles.flex]}>引用 · {anchor.title}</Text>
      {action('移除', () => {
        setAnchor(null);
        if (demoMode && versions.length === 1) setScope({ kind: 'version', through: versions[0] });
      }, false, busy || !!unsaved)}
    </View></View> : null}
    <View style={styles.composer}><View style={styles.composerContent}>
      <TextInput accessibilityLabel={practice ? '练习回答或追问' : '剧情问题'} multiline value={question} onChangeText={setQuestion} maxLength={MAX_DIALOGUE_AI_QUESTION}
        onKeyPress={event => {
          const key = event.nativeEvent as typeof event.nativeEvent & KeyboardEvent;
          if (key.key !== 'Enter' || key.shiftKey || key.altKey || key.metaKey || key.ctrlKey
            || key.isComposing || key.keyCode === 229) return;
          event.preventDefault();
          if (!key.repeat) void send();
        }}
        style={[styles.input, styles.flex]} placeholderTextColor={colors.mutedForeground} placeholder={practice ? (turns.length ? '试着改写，或继续提问…' : '输入你的回答，可以中英混用…') : '想聊哪段剧情？'}
        editable={!busy && !!access && !unsaved} />
      {pendingQuestion
        ? action('停止', () => request.current?.abort())
        : action('发送', () => void send(), true, busy || !question.trim() || !access || !!unsaved)}
    </View>
    </View>
    <Modal visible={panel !== null || trace !== null} transparent animationType="fade"
      onRequestClose={() => {
        if (changing) return;
        if (panel === 'scope-update') void acknowledgeScopeUpdate(false);
        else { setPanel(null); setTrace(null); }
      }}>
      <View style={styles.backdrop}>
        <View style={[styles.sheet, trace && styles.detailsSheet, { paddingBottom: Math.max(insets.bottom, spacing.md) }]} accessibilityViewIsModal>
          <View style={styles.sheetHeader}>
            <Text style={styles.title}>{trace ? traceTitle : panel === 'history' ? '历史对话' : panel === 'scope' ? '剧情范围' : panel === 'scope-update' ? '发现新剧情范围' : '跨会话记忆与偏好'}</Text>
            {action(panel === 'scope-update' ? '以后再说' : traceEnglish ? 'Close' : '关闭', () => {
              if (panel === 'scope-update') void acknowledgeScopeUpdate(false);
              else { setPanel(null); setTrace(null); }
            }, false, changing)}
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.sheetBody}>
            {trace?.kind === 'sources' ? traceSources.map((source, index) =>
              (trace.sourceIndex === undefined || trace.sourceIndex === index) ? <View key={index} style={styles.sourceEntry}>
                <Text style={styles.label}>[{index + 1}] {source.title} · {source.version}</Text>
                {source.speaker ? <Text style={styles.hint}>{source.speaker}</Text> : null}
                <Text selectable style={styles.body}>{source.en && (traceEnglish || !source.zh)
                  ? storyCitationText(source.en, 'en') : storyCitationText(source.zh, 'zh')}</Text>
                {!traceEnglish && source.en && source.zh ? <Text selectable style={styles.hint}>{storyCitationText(source.en, 'en')}</Text> : null}
                {traceEnglish && !source.en ? <Text style={styles.hint}>English text unavailable</Text> : null}
                <View style={styles.row}>{action(traceEnglish ? 'Open source' : '查看原文', () => {
                  setTrace(null);
                  openSource(source, traceEnglish);
                }, false, busy)}</View>
              </View> : null) : null}
            {trace?.kind === 'tools' && traceTurn ? <>
              {formatStoryTurnCacheStatus(traceTurn.usage) ? <Text selectable style={styles.hint}>
                {formatStoryTurnCacheStatus(traceTurn.usage)}</Text> : null}
              {formatStoryTurnUsage(traceTurn.usage) ? <Text selectable style={styles.hint}>
                {formatStoryTurnUsage(traceTurn.usage)}</Text> : null}
              {traceTurn.tools.length ? traceTurn.tools.map((tool, index) => <StoryToolCard key={index} tool={tool} english={traceEnglish} />)
                : <Text style={styles.hint}>{traceEnglish ? 'No tool results yet.' : '本轮没有检索记录。'}</Text>}
              {traceTurn.requests.length ? <View style={styles.row}>
                {action(traceEnglish ? 'Model context' : '本轮上下文', () => setTrace({ turn: traceTurn, kind: 'context' }))}
              </View> : null}
            </> : null}
            {trace?.kind === 'context' && traceTurn ? <>
              <View style={styles.row}>
                {action(traceEnglish ? 'Back to activity' : '返回处理过程', () => setTrace({ turn: traceTurn, kind: 'tools' }))}
              </View>
              <Text style={styles.hint}>{traceTurn.provider} · {traceTurn.model}</Text>
              {traceTurn.requests.map((messages, index) => <View key={index} style={styles.card}>
                <Text style={styles.label}>{traceEnglish ? 'Model request ' + (index + 1) : '第 ' + (index + 1) + ' 次模型请求'}</Text>
                <Text selectable style={styles.body}>{JSON.stringify(messages.filter((message, position) =>
                  position < 2 || message.role !== 'user').map(message => {
                  if (message.role !== 'tool' || !message.content) return message;
                  try { if (!JSON.parse(message.content)?.error) return message; } catch { return message; }
                  return { ...message, content: storyFailureMessage('unknown', traceEnglish ? 'en' : 'zh') };
                }), null, 2)}</Text>
              </View>)}
            </> : null}
            {panel === 'history' ? threads.length ? threads.map(entry => <View key={entry.id} style={styles.card}>
              <Text style={styles.label}>{entry.title}</Text>
              <Text style={styles.hint}>{new Date(entry.updatedAt).toLocaleString()}</Text>
              {confirmDeleteId === entry.id ? <>
                <Text accessibilityLiveRegion="polite" style={styles.error}>删除「{entry.title}」及该对话的工具记录？</Text>
                <View style={styles.row}>
                  {action('取消', () => { setConfirmDeleteId(null); setPanelError(''); }, false, changing)}
                  {action('确认删除', () => void deleteThread(entry), false, changing)}
                </View>
              </> : <View style={styles.row}>
                {entry.id === thread && entry.updatedAt === threadUpdatedAt
                  ? <Text style={styles.hint}>当前对话</Text>
                  : action(entry.id === thread ? '重新打开' : '继续对话', () => void openThread(entry.id), false, changing)}
                {action('删除', () => { setConfirmDeleteId(entry.id); setPanelError(''); }, false, changing)}
              </View>}
            </View>) : <Text style={styles.hint}>发送第一条消息后，对话就会出现在这里。</Text> : null}
            {panel === 'scope' ? <>
              <Text style={styles.hint}>选择已确认的剧情版本，或使用一条最近听读记录。更晚的版本不会进入检索。</Text>
              {recent.map(item => <View key={item.anchor.origin} style={styles.card}><Text style={styles.hint}>{originLabel[item.anchor.origin]} · {item.title}</Text>
                {action('仅查这一个任务', () => { setAnchor(item); setScope(ATTACHED); setPanel(null); }, false, changing)}</View>)}
              {versions.map(version => <Pressable key={version} accessibilityRole="button" style={styles.choice} disabled={changing} onPress={() => {
                setChanging(true);
                setPanelError('');
                const latest = latestStoryVersion(versions);
                if (!latest) { setPanelError('没有可用的剧情版本，请检查本地内容。'); setChanging(false); return; }
                const next = makeStoryScopePreference(version, latest);
                void saveStoryScopePreference(account, next).then(() => {
                  setScopePreference(next);
                  if (anchor && versions.indexOf(anchor.version) < versions.indexOf(version)) setAnchor(null);
                  setScope({ kind: 'version', through: version }); setPanel(null); setError('');
                }).catch(error => setPanelError(reportStoryUiError(error, '保存剧情范围失败，请重试。')))
                  .finally(() => setChanging(false));
              }}><Text style={styles.body}>{scope.kind === 'version' && scope.through === version ? '✓ ' : ''}已看到 {version}</Text></Pressable>)}
            </> : null}
            {panel === 'scope-update' ? (() => {
              const update = pendingStoryScopeUpdate(versions, scopePreference);
              return update ? <>
                <Text style={styles.body}>新增了剧情版本 {update.latest}。你的默认检索范围目前截至 {update.through}。</Text>
                <Text style={styles.hint}>选择后会记住到下一次剧情版本更新。已有对话仍保留各自原来的范围。</Text>
                {action(`保持当前范围 · 截至 ${update.through}`, () => void acknowledgeScopeUpdate(false), false, changing)}
                {action(`更新默认范围 · ${update.latest}`, () => void acknowledgeScopeUpdate(true), true, changing)}
              </> : <Text style={styles.hint}>剧情范围已更新。</Text>;
            })() : null}
            {panel === 'preference' ? <>
              <BrowserStoryMemoryPanel account={account} command={memoryCommand} changing={changing} setChanging={setChanging} action={action} />
              {editingPreference ? <>
                <Text style={styles.hint}>清空后保存即可删除通用对话偏好。</Text>
                <TextInput accessibilityLabel="通用对话偏好"
                  multiline value={preferenceDraft} editable={!changing} maxLength={240} style={styles.input} onChangeText={setPreferenceDraft} />
                {action('保存通用偏好', () => {
                  setChanging(true);
                  setPanelError('');
                  const next = preferenceDraft.trim();
                  void saveStoryPreference(account, next, preference).then(() => { setPreference(next); setEditingPreference(false); })
                    .catch(error => setPanelError(reportStoryUiError(error, '保存偏好失败。'))).finally(() => setChanging(false));
                }, true, changing)}
              </> : action('编辑通用对话偏好', () => void editPreference(), false, changing)}
            </> : null}
            {panelError ? <Text accessibilityLiveRegion="polite" style={styles.error}>{panelError}</Text> : null}
          </ScrollView>
        </View>
      </View>
    </Modal>
  </KeyboardAvoidingView>;
}

function PracticePrompt({ item, answered }: { item: ReadingPracticeContext; answered: boolean }) {
  const styles = useThemeStyles(createStyles);
  const [translation, setTranslation] = useState(false);
  const [reference, setReference] = useState(false);
  return <View style={styles.prompt}>
    <Text style={styles.hint}>读后练习 · 英语表达</Text>
    <Text selectable style={styles.promptTitle}>{item.question}</Text>
    {translation ? <Text selectable style={styles.body}>{item.translation}</Text> : null}
    <View style={styles.row}>
      {item.translation ? <Pressable accessibilityRole="button" style={styles.detailButton}
        accessibilityState={{ expanded: translation }} onPress={() => setTranslation(current => !current)}>
        <Text style={styles.link}>{translation ? '隐藏中文' : '显示中文'}</Text>
      </Pressable> : null}
      {answered ? <Pressable accessibilityRole="button" style={styles.detailButton}
        accessibilityState={{ expanded: reference }} onPress={() => setReference(current => !current)}>
        <Text style={styles.link}>{reference ? '收起参考答案' : '查看参考答案'}</Text>
      </Pressable> : null}
    </View>
    {reference ? <View style={styles.card}>
      <Text style={styles.label}>参考答案</Text>
      <Text selectable style={styles.answer}>{item.reference}</Text>
      <Text style={styles.hint}>原文依据</Text>
      {item.evidence.map((line, index) => <Text selectable key={index} style={styles.body}>{line}</Text>)}
    </View> : null}
    {!answered ? <Text style={styles.hint}>试着用英语回答。想不到的词可以先用中文写，AI 会帮你把整句话说得更自然。</Text> : null}
  </View>;
}

function StoryToolCard({ tool, english }: { tool: StoryTurn['tools'][number]; english: boolean }) {
  const styles = useThemeStyles(createStyles);
  const [open, setOpen] = useState(false);
  const summary = storyToolSummary(tool, english);
  const showResult = tool.status !== 'error' && tool.name !== 'model_format_retry';
  return <View style={styles.card}>
    <Text style={styles.label}>{storyToolName(tool.name, english)} · {tool.status === 'ok' ? (english ? 'Done' : '完成') : (english ? 'Failed' : '失败')}</Text>
    {summary ? <Text selectable style={styles.hint}>{summary.trim()}</Text> : null}
    {showResult ? <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} style={styles.control} onPress={() => setOpen(value => !value)}>
      <Text style={styles.link}>{open ? (english ? 'Hide arguments and results' : '收起参数与结果') : (english ? 'Show arguments and results' : '查看参数与结果')}</Text>
    </Pressable> : null}
    {showResult && open ? <>
      <Text selectable style={styles.hint}>{tool.name}</Text>
      <Text selectable style={styles.body}>{english ? 'Input' : '输入'} {tool.input}</Text>
      <Text selectable style={styles.body}>{english ? 'Result' : '返回'} {tool.output}</Text>
    </> : null}
  </View>;
}

const createStyles = (colors: ThemePalette) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  restoreScreen: { alignItems: 'center', justifyContent: 'center', gap: spacing.sm },
  header: { backgroundColor: colors.surface, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
  headerContent: { width: '100%', maxWidth: 1120, alignSelf: 'center', flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.sm, gap: spacing.xs, minHeight: 52 },
  title: { flexShrink: 1, color: colors.foreground, fontSize: 18, fontWeight: '700' },
  toolbar: { borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.border, backgroundColor: colors.surface },
  toolbarContent: { width: '100%', maxWidth: 1120, alignSelf: 'center', paddingHorizontal: spacing.sm, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' },
  contentWidth: { width: '100%', maxWidth: 960, alignSelf: 'center' },
  anchorContent: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.md },
  control: { minHeight: 44, justifyContent: 'center', paddingHorizontal: spacing.sm },
  primary: { backgroundColor: colors.primary, borderRadius: borderRadius.md },
  primaryText: { color: colors.primaryForeground, fontWeight: '600' },
  link: { color: colors.primaryDark, fontWeight: '600', fontSize: 14 },
  disabled: { opacity: 0.42 },
  loader: { padding: spacing.xl },
  list: { flex: 1 },
  timeline: { width: '100%', maxWidth: 960, alignSelf: 'center', padding: spacing.md, gap: spacing.md },
  promptLink: { minHeight: 44, flexDirection: 'row', gap: spacing.xs, alignItems: 'center', paddingLeft: spacing.sm },
  prompt: { paddingTop: spacing.md, gap: spacing.sm, paddingBottom: spacing.md },
  promptTitle: { fontSize: 20, lineHeight: 30, fontWeight: '600', color: colors.foreground },
  welcome: { width: '100%', paddingTop: spacing.xl, gap: spacing.md },
  turn: { paddingVertical: spacing.xs, gap: spacing.sm },
  questionMeta: { alignSelf: 'flex-end', width: '100%', flexDirection: 'row', justifyContent: 'flex-end', gap: spacing.sm, paddingHorizontal: spacing.xs },
  question: { alignSelf: 'flex-end', maxWidth: 680, borderRadius: borderRadius.lg, backgroundColor: colors.primarySoft, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, color: colors.foreground, fontSize: 15, lineHeight: 22 },
  assistant: { alignSelf: 'flex-start', width: '100%', maxWidth: 900, borderRadius: borderRadius.lg, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, padding: spacing.md, gap: spacing.sm },
  detailButton: { minHeight: 36, flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingRight: spacing.sm },
  detailText: { color: colors.mutedForeground, fontSize: 13, lineHeight: 19, flexShrink: 1 },
  answer: { color: colors.foreground, fontSize: 16, lineHeight: 26 },
  sourceEntry: { paddingVertical: spacing.sm, gap: spacing.xs, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
  assistantMeta: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  assistantLabel: { color: colors.foreground, fontSize: 14, fontWeight: '600', marginRight: 'auto' },
  card: { backgroundColor: colors.surface, padding: spacing.md, borderRadius: borderRadius.lg, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, gap: spacing.xs },
  label: { color: colors.foreground, fontSize: 14, fontWeight: '600' },
  body: { color: colors.foreground, fontSize: 15, lineHeight: 22 },
  hint: { color: colors.mutedForeground, fontSize: 13, lineHeight: 19 },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.xs },
  errorBar: { paddingHorizontal: spacing.md, paddingTop: spacing.sm },
  readingWarning: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.xs },
  notice: { margin: spacing.md, color: colors.mutedForeground },
  error: { color: colors.error, fontSize: 14, lineHeight: 20 },
  anchor: { backgroundColor: colors.primarySoft },
  composer: { paddingHorizontal: spacing.md, borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.border, backgroundColor: colors.surface },
  composerContent: { width: '100%', maxWidth: 960, alignSelf: 'center', flexDirection: 'row', alignItems: 'flex-end', gap: spacing.sm, paddingVertical: spacing.md },
  input: { minHeight: 44, maxHeight: 144, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, borderRadius: borderRadius.md, color: colors.foreground, padding: spacing.sm, fontSize: 15 },
  flex: { flex: 1 },
  backdrop: { flex: 1, backgroundColor: '#0007', justifyContent: 'flex-end' },
  sheet: { maxHeight: '90%', backgroundColor: colors.surface, borderTopLeftRadius: borderRadius.xl, borderTopRightRadius: borderRadius.xl },
  detailsSheet: { width: '100%', maxWidth: 820, alignSelf: 'center' },
  sheetHeader: { paddingLeft: spacing.md, paddingRight: spacing.sm, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
  sheetBody: { padding: spacing.md, gap: spacing.sm },
  choice: { minHeight: 44, justifyContent: 'center', paddingHorizontal: spacing.sm, backgroundColor: colors.muted, borderRadius: borderRadius.md },
});
