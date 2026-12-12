import { useCallback, useEffect, useRef, useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { ActivityIndicator, FlatList, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { randomUUID } from 'expo-crypto';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppTheme, useThemeStyles } from '../components/AppThemeProvider';
import { useReadingProgress } from '../hooks/useReadingProgress';
import { useSafeBack } from '../hooks/useSafeBack';
import { retryReadingProgress } from '../lib/reading-progress';
import { DeepSeekCredentialError, DeepSeekRequestError, MAX_DIALOGUE_AI_QUESTION, readDialogueAiSettings } from './browser-debug-dialogue-ai.web';
import { createFailedStoryTurn, createPendingStoryTurn, formatStoryTurnCacheStatus, formatStoryTurnUsage, isStoryTurnComplete, runStoryTurn, storyTurnDiagnostics, type StoryAccess, type StoryAnchor, type StoryScope, type StorySource, type StoryTurn } from './browser-debug-story-agent.web';
import { appendStoryTurn, listStoryThreads, readStoryMemory, readStoryPreference, readStoryScopePreference, readStoryThread, removeStoryThread, saveStoryPreference, saveStoryScopePreference, type StoryThread } from './browser-story-history.web';
import { BrowserStoryMemoryPanel } from './BrowserStoryMemoryPanel.web';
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
  id: string;
  turn: StoryTurn;
  threadScope: StoryScope;
  threadAnchor: StoryAnchor | null;
};

function reportStoryUiError(error: unknown, message: string) {
  console.warn('[story-companion]', error);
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
  plan_search: '分析关键词', search_dialogue: '搜索本地剧情', read_dialogue_context: '展开原文',
  validate_citations: '校验出处引用', compose: '整理本轮回答',
  model_format_retry: '修正模型输出格式', model_cache: '本机模型缓存',
  saved_memory: '本轮使用的跨会话记忆', read_named_tasks: '读取点名任务和相邻剧情',
  research: '判断是否需要补查', request_model: '请求模型', turn_failure: '本轮异常',
};
const englishToolNames: Record<string, string> = {
  plan_search: 'Plan local search', search_dialogue: 'Search local quests', read_dialogue_context: 'Read source passage',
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
    <View style={styles.header}><Pressable onPress={back} style={styles.control}><Text style={styles.link}>返回</Text></Pressable><Text style={styles.title}>剧情伴学</Text></View>
    <Text style={styles.notice}>{message || '请登录后使用剧情伴学，会话保存在本机对应账号下。'}</Text>
    {onRetry ? <Pressable accessibilityRole="button" onPress={onRetry} style={styles.control}><Text style={styles.link}>重试</Text></Pressable> : null}
  </View>;
}

function StoryWorkspace({ account, reading }: { account: string; reading: ReturnType<typeof useReadingProgress> }) {
  const router = useRouter();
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
      const [localAccess, history, savedPreference, savedScopePreference] = await Promise.all([
        readLocalAccess(account), listStoryThreads(account), readStoryPreference(account), readStoryScopePreference(account),
      ]);
      const allowed = sortStoryVersionsNewestFirst((await readLocalQuestVersions(localAccess)).map(entry => entry.version));
      if (!allowed.length) throw new Error('没有可用的本地剧情版本，请检查内容索引与任务正文是否来自同一内容包。');
      if (demoMode && allowed.length !== 1) {
        throw new Error(`演示内容应当只有一个剧情范围，当前读取到 ${allowed.length} 个；请检查本地内容包。`);
      }
      const existing = history[0] ? await readStoryThread(account, history[0].id) : null;
      const selected = existing ? await describeAnchor(existing.anchor, allowed) : null;
      let selectedPreference = demoMode ? null : savedScopePreference;
      if (!demoMode && !selectedPreference && existing?.scope.kind === 'version' && allowed.includes(existing.scope.through)) {
        selectedPreference = makeStoryScopePreference(existing.scope.through, existing.scope.through);
        await saveStoryScopePreference(account, selectedPreference);
      }
      const latest = latestStoryVersion(allowed);
      if (!active) return;
      setVersions(allowed);
      setAccess(localAccess);
      setThreads(history);
      setPreference(savedPreference);
      setScopePreference(selectedPreference);
      if (selectedPreference && !allowed.includes(selectedPreference.through)) {
        setError(`已记住的默认剧情范围 ${selectedPreference.through} 当前不可用，请手动选择一个可用版本。`);
      }
      if (existing) {
        setThread(history[0].id);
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
      if (active) setError(reportStoryUiError(error, '读取剧情伴学失败。'));
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [account, demoMode, loadRevision]);

  useEffect(() => {
    if (!versions.length) return;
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
  }, [account, reading.records, versions]);

  const busy = loading || changing || !!pendingQuestion;
  const scopeLabel = scope.kind === 'version' ? `截至 ${scope.through}` : anchor ? '仅所选任务' : '尚未选择剧情范围';

  function startNew() {
    setThread(randomUUID());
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

  async function openThread(id: string) {
    setChanging(true);
    setPanelError('');
    try {
      const record = await readStoryThread(account, id);
      const selected = await describeAnchor(record.anchor, versions);
      const unavailableScope = record.scope.kind === 'version' && !versions.includes(record.scope.through);
      setThread(id);
      setTurns(record.turns);
      setScope(demoMode && record.scope.kind === 'attached' && !record.anchor
        ? { kind: 'version', through: versions[0] } : record.scope);
      setAnchor(selected);
      setQuestion('');
      setPanel(unavailableScope ? 'scope' : null);
      setError(unavailableScope
        ? `当前对话使用的剧情范围 ${record.scope.kind === 'version' ? record.scope.through : ''} 已不可用，请重新选择版本范围。`
        : record.anchor && !selected ? '原引用已不可用，请重新选择一条对白。' : '');
      scrollToLatest.current = true;
    } catch (error) {
      setPanelError(reportStoryUiError(error, '打开历史对话失败。'));
    } finally { setChanging(false); }
  }

  async function deleteThread(id: string) {
    if (changing || confirmDeleteId !== id) return;
    setChanging(true);
    setPanelError('');
    try {
      await removeStoryThread(account, id);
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
    await appendStoryTurn(account, draft.thread, draft.id, draft.threadScope, draft.threadAnchor, draft.turn);
    if (!mounted.current) return;
    scrollToLatest.current = true;
    setTurns(current => replaceTurn(current, draft.turn));
    setThreads(current => [
      { id: draft.thread, title: current.find(item => item.id === draft.thread)?.title ?? draft.turn.question.slice(0, 60), updatedAt: Date.now() },
      ...current.filter(item => item.id !== draft.thread),
    ]);
    setUnsaved(null);
  }

  async function performTurn(draft: PendingSave, settings: NonNullable<Awaited<ReturnType<typeof readDialogueAiSettings>>>, previous: StoryTurn[], controller: AbortController) {
    const questionText = draft.turn.question;
    const language = storyReplyLanguage(questionText);
    const english = language === 'en';
    const turnScope = draft.turn.scope ?? draft.threadScope;
    const turnAnchor = draft.turn.anchor ?? null;
    const createdAt = draft.turn.createdAt ?? Date.now();
    let timedOut = false;
    const timeout = setTimeout(() => { timedOut = true; controller.abort(); }, 90_000);
    setError('');
    setPendingQuestion(questionText);
    setStep(english ? 'Planning the search…' : '正在分析问题…');
    const pending: StoryTurn = { ...draft.turn, language, status: 'pending', error: undefined, updatedAt: Date.now() };
    setTurns(current => replaceTurn(current, pending));
    scrollToLatest.current = true;
    try {
      const memory = await readStoryMemory(account);
      const turn = await runStoryTurn({
        access: access!, settings, question: questionText, scope: turnScope, anchor: turnAnchor, previous, memory,
        preference: memory.enabled ? preference : undefined,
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
      const completedDraft = { ...draft, turn };
      setStep(english ? 'Saving this turn…' : '正在保存本轮对话…');
      try { await saveTurn(completedDraft); } catch (error) {
        if (mounted.current) {
          setUnsaved(completedDraft);
          setTurns(current => replaceTurn(current, turn));
          setError(reportStoryUiError(error, '回答已生成，但未能保存。请重试保存。'));
        }
      }
    } catch (error) {
      const failureKind: StoryFailureKind = timedOut ? 'timeout' : controller.signal.aborted ? 'stopped'
        : error instanceof DeepSeekCredentialError ? 'credential'
          : error instanceof DeepSeekRequestError ? error.kind : 'unknown';
      const detail = error instanceof Error ? error.message : String(error);
      const diagnostics = storyTurnDiagnostics(error);
      const failedTurn = { ...createFailedStoryTurn({
        id: draft.id, question: questionText, scope: turnScope, anchor: turnAnchor, error: detail,
        model: settings.model, createdAt, diagnostics: {
          ...diagnostics,
          tools: diagnostics?.tools?.some(tool => tool.status === 'error') ? diagnostics.tools
            : [...(diagnostics?.tools ?? []), { name: 'turn_failure', status: 'error', input: '{}', output: JSON.stringify({ error: detail }) }],
        },
      }), language, failureKind };
      const failedDraft = { ...draft, turn: failedTurn };
      if (mounted.current) setTurns(current => replaceTurn(current, failedTurn));
      try { await saveTurn(failedDraft); } catch (saveError) {
        if (mounted.current) {
          setUnsaved(failedDraft);
          setTurns(current => replaceTurn(current, failedTurn));
          setError(reportStoryUiError(saveError, '这轮对话未能保存，请重试保存。'));
        }
      }
    } finally {
      clearTimeout(timeout);
      if (mounted.current) setPendingQuestion('');
    }
  }

  async function send() {
    const prompt = question.trim();
    if (busy || request.current || !prompt || !access || unsaved) return;
    const command = readStoryMemoryCommand(prompt);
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
      setChanging(false);
      setQuestion('');
      const id = randomUUID();
      const createdAt = Date.now();
      const turn = createPendingStoryTurn({ id, question: prompt, scope: turnScope, anchor: anchor?.anchor ?? null, model: settings.model, createdAt });
      await performTurn({ thread, id, turn, threadScope: turnScope, threadAnchor: anchor?.anchor ?? null },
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
      const id = turn.id || randomUUID();
      const createdAt = turn.createdAt ?? Date.now();
      const pending = createPendingStoryTurn({ id, question: turn.question, scope: turnScope, anchor: turnAnchor, model: settings.model, createdAt });
      setChanging(false);
      await performTurn({ thread, id, turn: pending, threadScope: scope, threadAnchor: anchor?.anchor ?? null }, settings,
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
    setPreferenceDraft(preference);
    setEditingPreference(false);
    showPanel('preference');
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
        <Text accessibilityRole="header" style={styles.title}>剧情伴学</Text>
        {action('历史', () => showPanel('history'), false, busy || !!unsaved)}
        {action('＋新对话', startNew, false, busy || !!unsaved)}
      </View>
    </View>
    <View style={styles.toolbar}>
      <View style={styles.toolbarContent}>
        {!demoMode ? action(`剧情范围 · ${scopeLabel}`, () => showPanel('scope'), false, busy || !access || !!unsaved) : null}
        {action('偏好', () => openPreferences(), false, busy || !access)}
      </View>
    </View>
    {loading ? <ActivityIndicator color={colors.primary} style={styles.loader} accessibilityLabel="正在读取对话" /> : <FlatList
      ref={list} data={turns} keyExtractor={(_turn, i) => String(i)} style={styles.list} contentContainerStyle={styles.timeline}
      keyboardShouldPersistTaps="handled" ListEmptyComponent={pendingQuestion ? null : empty}
      onContentSizeChange={() => {
        if (!scrollToLatest.current) return;
        scrollToLatest.current = false;
        list.current?.scrollToEnd({ animated: true });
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
            <Text style={styles.assistantLabel}>剧情伴学</Text>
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
              {failureKind === 'credential'
                ? action(english ? 'AI settings' : '检查 AI 设置', () => router.push({ pathname: '/ai-settings', params: { section: 'dialogue', edit: '1' } }), true) :
                  action(english ? 'Retry' : '重试', () => void retryTurn(item), true, busy || !!unsaved)}
            </View>
          </> : pending ? null : <Text selectable style={styles.answer}>
            {allSources.length ? item.reply.split(/(\[[1-9]\d*\])/u).map((part, index) => {
              const sourceIndex = index % 2 === 1 ? Number(part.slice(1, -1)) - 1 : -1;
              const source = allSources[sourceIndex];
              return source ? <button key={index} type="button"
                aria-label={english ? 'Source ' + (sourceIndex + 1) + ', ' + source.title : '出处 ' + (sourceIndex + 1) + '，' + source.title}
                style={{ color: colors.primaryDark, fontFamily: 'inherit', fontSize: 13, fontWeight: 600,
                  textDecoration: 'underline', background: 'transparent', border: 0, padding: 0, cursor: 'pointer' }}
                onClick={() => setTrace({ turn: item, kind: 'sources', sourceIndex })}>
                {part}
              </button> : part;
            }) : item.reply}
          </Text>}
        </View>
      </View>;
      }}
    />}
    {error ? <View style={styles.errorBar}><View style={styles.contentWidth}>
      <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text>
      {!access && !loading ? action('重新读取', () => setLoadRevision(value => value + 1)) : null}
      {unsaved ? action('重试保存', () => {
        setChanging(true);
        void saveTurn(unsaved).then(() => setError('')).catch(error => setError(reportStoryUiError(error, '保存失败，仍可重试。'))).finally(() => setChanging(false));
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
      <TextInput accessibilityLabel="剧情问题" multiline value={question} onChangeText={setQuestion} maxLength={MAX_DIALOGUE_AI_QUESTION}
        onKeyPress={event => {
          const key = event.nativeEvent as typeof event.nativeEvent & KeyboardEvent;
          if (key.key !== 'Enter' || key.shiftKey || key.altKey || key.metaKey || key.ctrlKey
            || key.isComposing || key.keyCode === 229) return;
          event.preventDefault();
          if (!key.repeat) void send();
        }}
        style={[styles.input, styles.flex]} placeholderTextColor={colors.mutedForeground} placeholder="想聊哪段剧情？" editable={!busy && !unsaved} />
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
                <Text selectable style={styles.body}>{traceEnglish ? source.en || source.zh : source.zh || source.en}</Text>
                {!traceEnglish && source.en && source.zh ? <Text selectable style={styles.hint}>{source.en}</Text> : null}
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
                  {action('确认删除', () => void deleteThread(entry.id), false, changing)}
                </View>
              </> : <View style={styles.row}>
                {action(entry.id === thread ? '当前对话' : '继续对话', () => void openThread(entry.id), false, changing || entry.id === thread)}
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
                  void saveStoryPreference(account, next).then(() => { setPreference(next); setEditingPreference(false); })
                    .catch(error => setPanelError(reportStoryUiError(error, '保存偏好失败。'))).finally(() => setChanging(false));
                }, true, changing)}
              </> : action('编辑通用对话偏好', () => setEditingPreference(true), false, changing)}
            </> : null}
            {panelError ? <Text accessibilityLiveRegion="polite" style={styles.error}>{panelError}</Text> : null}
          </ScrollView>
        </View>
      </View>
    </Modal>
  </KeyboardAvoidingView>;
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
