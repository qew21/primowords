import { useCallback, useEffect, useRef, useState } from 'react';
import { useFocusEffect, useRouter } from 'expo-router';
import { randomUUID } from 'expo-crypto';
import { createFailedStoryTurn, createPendingStoryTurn, runStoryTurn, storyTurnDiagnostics, type StoryAnchor, type StoryScope, type StoryTurn } from './browser-debug-story-agent.web';
import { DeepSeekCredentialError, DeepSeekRequestError, dialogueAiProvider, readDialogueAiSettings, type DialogueAiSettings } from './browser-debug-dialogue-ai.web';
import { appendStoryTurn, readStoryContext, readStoryMemory, readStoryPreference, StoryHistoryConflictError } from './browser-story-history.web';
import { readStoryMemoryCommand, type StoryMemoryCommand } from './story-memory';
import { readingTutorLanguage } from './reading-tutor';
import { storyReplyLanguage } from './story-language';
import type { StoryFailureKind } from './story-failure';
import { replaceTurn, reportStoryUiError, storyToolName } from './story-chat-helpers.web';
import { describeAnchor, type useStoryConversation } from './useStoryConversation.web';

type PendingSave = {
  thread: string;
  expectedUpdatedAt: number | null;
  id: string;
  turn: StoryTurn;
  threadScope: StoryScope;
  threadAnchor: StoryAnchor | null;
};

export function useStoryRequest(session: ReturnType<typeof useStoryConversation>, openPreferences: (command: StoryMemoryCommand) => void) {
  const {
    account, access, thread, threadUpdatedAt, setThreadUpdatedAt, turns, setTurns, followReply, scrollToLatest,
    scope, setScope, anchor, versions, practice, demoMode, loading, changing, setChanging, setError, showPanel, question, setQuestion,
  } = session;
  const router = useRouter();
  const [activeId, setActiveId] = useState<string | null>(null);
  const [step, setStep] = useState('');
  const [unsaved, setUnsaved] = useState<PendingSave | null>(null);
  const [saveConflict, setSaveConflict] = useState(false);
  const request = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  const busy = loading || changing || !!activeId;
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useFocusEffect(useCallback(() => () => { request.current?.abort(); }, []));

  async function saveTurn(draft: PendingSave) {
    const updatedAt = await appendStoryTurn(account, draft.thread, draft.id, draft.threadScope, draft.threadAnchor,
      draft.turn, draft.expectedUpdatedAt);
    if (!mounted.current) return;
    setThreadUpdatedAt(updatedAt);
    setSaveConflict(false);
    setUnsaved(null);
    // Release the in-memory trace as soon as the transaction commits. Reopen
    // details from this account's diagnostic store so expiry and clear take effect.
    setTurns(current => replaceTurn(current, { ...draft.turn, tools: [], requests: [] }));
  }

  async function retrySave() {
    if (!unsaved || busy || saveConflict) return;
    setChanging(true);
    try {
      await saveTurn(unsaved);
      setError('');
    } catch (error) {
      setSaveConflict(error instanceof StoryHistoryConflictError);
      setError(reportStoryUiError(error, '保存失败，仍可重试。'));
    } finally { setChanging(false); }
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

  async function performTurn(draft: PendingSave, settings: DialogueAiSettings, previous: StoryTurn[], controller: AbortController) {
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
    setActiveId(draft.id);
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
      if (mounted.current) setActiveId(null);
    }
  }

  async function send(retry?: StoryTurn) {
    const prompt = retry ? retry.question : question.trim();
    if (busy || request.current || !prompt || !access || unsaved) return;
    if (/\bsk-[A-Za-z0-9_-]{16,}/u.test(prompt)) {
      setError('输入中可能包含 API Key。请删除密钥后再提问。');
      return;
    }
    const command = retry || practice ? null : readStoryMemoryCommand(prompt);
    if (command) {
      openPreferences(command);
      setQuestion('');
      return;
    }
    if (retry && (!retry.id || !turns.some(turn => turn.id === retry.id))) {
      setError('找不到要重试的消息，请重新打开这条对话。');
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    setChanging(true);
    try {
      let turnScope = retry?.scope ?? scope;
      const turnAnchor = !retry ? anchor?.anchor ?? null
        : retry.anchor === undefined && retry.anchorItemId === anchor?.anchor.itemId ? anchor?.anchor ?? null : retry.anchor ?? null;
      if (retry && turnScope.kind === 'attached' && !await describeAnchor(turnAnchor, versions)) {
        setError('这条失败消息的原剧情引用已不可用，请重新选择对白后再试。');
        return;
      }
      if (controller.signal.aborted) return;
      let settings;
      try { settings = await readDialogueAiSettings(); }
      catch {
        if (!controller.signal.aborted) router.push('/ai-settings');
        return;
      }
      if (controller.signal.aborted) return;
      if (!settings) { router.push('/ai-settings'); return; }
      if (!retry && turnScope.kind === 'attached' && !anchor && demoMode && versions.length === 1) {
        turnScope = { kind: 'version', through: versions[0] };
        setScope(turnScope);
      }
      if (turnScope.kind === 'attached' && !turnAnchor) {
        setError('请选择最近听读的对白，或在「剧情范围」确认一个版本。');
        showPanel('scope');
        return;
      }
      const id = retry?.id ?? randomUUID();
      const turn = createPendingStoryTurn({
        id, question: prompt, scope: turnScope, anchor: turnAnchor, model: settings.model,
        createdAt: retry?.createdAt ?? Date.now(), practice: retry ? retry.practice : practice,
      });
      // The context window is independent of how many UI pages have been opened.
      // This also verifies the thread revision before clearing the user's draft.
      const previous = await readStoryContext(account, thread, threadUpdatedAt, turn, retry?.id);
      if (controller.signal.aborted) return;
      setChanging(false);
      if (!retry) setQuestion('');
      await performTurn({
        thread, expectedUpdatedAt: threadUpdatedAt, id, turn, threadScope: retry ? scope : turnScope, threadAnchor: anchor?.anchor ?? null,
      }, settings, previous, controller);
    } catch (error) {
      if (!controller.signal.aborted) setError(reportStoryUiError(error, retry ? '重试失败，请稍后再试。' : '本轮对话失败，请重试。'));
    } finally {
      if (request.current === controller) {
        request.current = null;
        if (mounted.current) setChanging(false);
      }
    }
  }

  function discardUnsaved() {
    setUnsaved(null);
    setSaveConflict(false);
    session.startNew();
    void session.openHistory();
  }

  return {
    send, retrySave, discardUnsaved, activeId, busy, step, unsaved, saveConflict,
    stop: () => request.current?.abort(),
  };
}
