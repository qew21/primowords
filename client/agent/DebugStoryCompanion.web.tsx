import { GameSettingTextReaderPanel } from '../components/GameSettingTextReaderPanel';
import { SafeAreaView } from 'react-native-safe-area-context';
import { SheetCloseButton } from '../components/SettingsControls';
import { ChatIcon } from './ChatIcon';
import { KeyboardViewport, FormScrollView, FormInput } from '../components/KeyboardViewport';
import { useEffect, useRef, useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { ActivityIndicator, type FlatList, Keyboard, Modal, Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppTheme, useThemeStyles } from '../components/AppThemeProvider';
import { useReadingProgress } from '../hooks/useReadingProgress';
import { useSafeBack } from '../hooks/useSafeBack';
import { retryReadingProgress } from '../lib/reading-progress';
import { createQuestOpenRequestId } from '../lib/navigation';
import { publicClientConfig } from '../lib/public-client-config';
import { restoreAuthentication } from '../lib/api';
import { spacing } from '../theme';
import { MAX_DIALOGUE_AI_QUESTION, type StorySource, type StoryTurn } from './story-agent';
import { readStoryPreference, saveStoryPreference } from './browser-story-history.web';
import { BrowserStoryMemoryPanel } from './BrowserStoryMemoryPanel.web';
import { practiceLabel } from './reading-conversations';
import { storyReplyLanguage } from './story-language';
import type { StoryMemoryCommand } from './story-memory';
import { pendingStoryScopeUpdate, storyScopeLabel } from './story-scope';
import { storyCitationText } from './story-retrieval';
import { StoryHistoryPanel } from './StoryHistoryPanel.web';
import { StoryActivity, type StoryTrace } from './StoryActivity.web';
import { StoryTimeline } from './StoryTimeline.web';
import { useStoryConversation } from './useStoryConversation.web';
import { useStoryRequest } from './useStoryRequest.web';
import { reportStoryUiError } from './story-chat-helpers.web';
import { createStyles } from './story-chat-styles.web';

const originLabel = { listen: '接着聊上次听的', read: '接着聊上次读的', dialogue: '当前对白' } as const;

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
  const session = useStoryConversation(account, reading);
  const {
    loading, changing, setChanging, error, retryLoad, hasLink, access, openHistory, startNew, thread,
    turns, scope, scopePreference, versions, demoMode, practice, anchor, selectAnchor, recent, recentError,
    panel, setPanel, showPanel, panelError, setPanelError, selectScope, acknowledgeScopeUpdate,
    followReply, scrollToLatest, question, setQuestion,
  } = session;
  const request = useStoryRequest(session, openPreferences);
  const { busy, activeId, unsaved, saveConflict, retrySave, discardUnsaved, send, stop } = request;
  const [trace, setTrace] = useState<StoryTrace | null>(null);
  const list = useRef<FlatList<StoryTurn>>(null);
  const back = useSafeBack(undefined, '/quests');
  const insets = useSafeAreaInsets();
  const styles = useThemeStyles(createStyles);
  const { colors } = useAppTheme();
  const [retryingProgress, setRetryingProgress] = useState(false);
  const [preference, setPreference] = useState('');
  const [preferenceDraft, setPreferenceDraft] = useState('');
  const [editingPreference, setEditingPreference] = useState(false);
  const [memoryCommand, setMemoryCommand] = useState<StoryMemoryCommand | null>(null);
  const scopeLabel = storyScopeLabel(scope, !!anchor);

  const [archiveSource, setArchiveSource] = useState<StorySource | null>(null);
  const [archiveLanguage, setArchiveLanguage] = useState<'zh' | 'en' | 'both' | 'ja'>('both');
  function openSource(source: StorySource, english: boolean) {
    if (source.archiveCategory) {
      setArchiveLanguage(english ? 'en' : 'both');
      setArchiveSource(source);
      return;
    }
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

  const retryProgress = () => {
    setRetryingProgress(true);
    void retryReadingProgress().catch(() => undefined).finally(() => setRetryingProgress(false));
  };
  const empty = <View style={styles.welcome}>
    <Text style={styles.title}>想聊哪段剧情？</Text>
    <Text style={styles.hint}>{demoMode ? '选一条最近的对白继续聊，也可以直接提问。' : '选择最近对白，或在顶部设置剧情范围。'}</Text>
    {recent.map(item => <Pressable accessibilityRole="button" key={item.anchor.origin} style={styles.card} onPress={() => {
      selectAnchor(item);
      if (!question.trim()) setQuestion('从这段剧情里挑一句日常能用的英语，带我练一下。');
    }}>
      <Text style={styles.link}>{originLabel[item.anchor.origin]}</Text><Text style={styles.body}>{item.title}</Text>
    </Pressable>)}
    {recentError ? <Text style={styles.error}>{recentError}</Text> : null}
    {reading.error ? <View style={styles.readingWarning}>
      <Text style={[styles.error, styles.flex]}>暂时无法读取听读记录，请重试。</Text>
      {action(retryingProgress ? '正在重试…' : '重试读取', retryProgress, false, retryingProgress)}
    </View> : null}
  </View>;

  const traceTurn = trace && turns.find(item => item.id === trace.id);
  const traceEnglish = traceTurn ? (traceTurn.language ?? storyReplyLanguage(traceTurn.question)) === 'en' : false;
  const traceSources = traceTurn?.sources ?? (traceTurn?.source ? [traceTurn.source] : []);
  const traceTitle = trace?.kind === 'sources' ? (traceEnglish ? 'Sources' : '剧情出处')
    : trace?.kind === 'tools' ? (traceEnglish ? 'Activity' : '处理过程')
      : (traceEnglish ? 'Model context' : '本轮上下文');

  return <KeyboardViewport style={[styles.screen, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
    <View style={styles.header}>
      <View style={styles.headerContent}>
        <ChatIcon icon="arrow-back" label="返回" onPress={back} />
        <View style={styles.flex}>
          {demoMode ? <Text accessibilityRole="header" style={styles.title}>AI</Text> :
            <Pressable accessibilityRole="button" accessibilityLabel={'剧情范围，' + scopeLabel}
              disabled={busy || !access || !!unsaved} onPress={() => { Keyboard.dismiss(); showPanel('scope'); }}
              style={styles.scope}>
              <Text numberOfLines={1} style={[styles.link, {flexShrink:1}]}>{scopeLabel}</Text>
              <Ionicons name="chevron-down" size={14} color={colors.primaryDark} />
            </Pressable>}
        </View>
        <ChatIcon icon="time-outline" label="历史对话" onPress={() => { Keyboard.dismiss(); void openHistory(); }} disabled={busy || !access || !!unsaved} />
        <ChatIcon icon="create-outline" label="新对话" onPress={() => startNew()} disabled={busy || !access || !!unsaved} />
        <ChatIcon icon="options-outline" label="记忆与偏好" onPress={() => { Keyboard.dismiss(); openPreferences(); }} disabled={busy || !access} />
      </View>
    </View>
    {practice && <View style={styles.toolbar}>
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
      </View>
    </View>}
    <StoryTimeline key={thread} session={session} request={request} list={list} setTrace={setTrace} empty={empty} />
    {error ? <ScrollView keyboardShouldPersistTaps="handled" style={styles.errorBar}><View style={styles.contentWidth}>
      <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text>
      {!access && !loading ? <View style={styles.row}>
        {action('重新读取', retryLoad)}
        {hasLink
          ? action('回到 AI', () => router.replace('/story-companion')) : null}
      </View> : null}
      {unsaved && saveConflict ? <>
        <Text style={styles.hint}>本轮仅在此页显示。返回历史将放弃本轮未保存的内容。</Text>
        {action('放弃本轮并返回历史', discardUnsaved, false, busy)}
      </> : unsaved ? action('重试保存', () => void retrySave(), true, busy) : null}
    </View></ScrollView> : null}
    {anchor ? <View style={styles.anchor}><View style={[styles.contentWidth, styles.anchorContent]}>
      <Text numberOfLines={1} style={[styles.hint, styles.flex]}>引用 · {anchor.title}</Text>
      <ChatIcon icon="close" label="移除引用" onPress={() => selectAnchor(null)} disabled={busy || !!unsaved} />
    </View></View> : null}
    <View style={styles.composer}><View style={styles.composerContent}>
      <TextInput accessibilityLabel={practice ? '练习回答或追问' : '剧情问题'} multiline value={question} onChangeText={setQuestion} maxLength={MAX_DIALOGUE_AI_QUESTION}
        onKeyPress={event => {
          if (Platform.OS !== 'web') return;
          const key = event.nativeEvent as typeof event.nativeEvent & KeyboardEvent;
          if (key.key !== 'Enter' || key.shiftKey || key.altKey || key.metaKey || key.ctrlKey
            || key.isComposing || key.keyCode === 229) return;
          event.preventDefault();
          if (!key.repeat) void send();
        }}
        scrollEnabled {...(Platform.OS === 'web' ? { rows: 1 } : {})} style={[styles.input, styles.flex, styles.draft]} placeholderTextColor={colors.mutedForeground} placeholder={practice ? (turns.length ? '试着改写，或继续提问…' : '输入你的回答，可以中英混用…') : '想聊哪段剧情？'}
        editable={!busy && !!access && !unsaved} />
      {activeId
        ? <ChatIcon icon="stop" label="停止生成" onPress={stop} primary />
        : <ChatIcon icon="arrow-up" label="发送" onPress={() => void send()} primary disabled={busy || !question.trim() || !access || !!unsaved} />}
    </View>
    </View>
    <Modal visible={panel !== null || trace !== null} transparent animationType="fade"
      onRequestClose={() => {
        if (changing) return;
        if (panel === 'scope-update') void acknowledgeScopeUpdate(false);
        else { setPanel(null); setTrace(null); }
      }}>
      <KeyboardViewport style={styles.backdrop}>
        <View style={[styles.sheet, trace && styles.detailsSheet, { paddingBottom: Math.max(insets.bottom, spacing.md) }]} accessibilityViewIsModal>
          <View style={styles.sheetHeader}>
            <Text style={styles.title}>{trace ? traceTitle : panel === 'history' ? '历史对话' : panel === 'scope' ? '剧情范围' : panel === 'scope-update' ? '发现新剧情范围' : '跨会话记忆与偏好'}</Text>
            {panel === 'scope-update'
              ? action('本次不更新', () => void acknowledgeScopeUpdate(false), false, changing)
              : <SheetCloseButton label={traceEnglish ? 'Close' : '关闭'} disabled={changing}
                  onPress={() => { setPanel(null); setTrace(null); }} />}
          </View>
          <FormScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.sheetBody}>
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
            {trace && trace.kind !== 'sources' && traceTurn ? <StoryActivity
              key={traceTurn.id} account={account} thread={thread} turn={traceTurn} english={traceEnglish}
              live={activeId === traceTurn.id || unsaved?.turn === traceTurn} context={trace.kind === 'context'}
              onToggle={() => setTrace({ id: traceTurn.id, kind: trace.kind === 'tools' ? 'context' : 'tools' })}
            /> : null}
            {panel === 'history' ? <StoryHistoryPanel session={session} /> : null}
            {panel === 'scope' ? <>
              <Pressable accessibilityRole="button" accessibilityState={{ selected: scope.kind === 'version' && !!scope.followLatest }}
                style={styles.choice} disabled={changing} onPress={() => void selectScope(null)}>
                <Text style={styles.body}>{scope.kind === 'version' && scope.followLatest ? '✓ ' : ''}始终跟随最新版本</Text>
                <Text style={styles.hint}>当前对话和新对话会自动包含新剧情，可能涉及剧透。</Text>
              </Pressable>
              <Text style={styles.hint}>只想查已看过的剧情？请选择任务或固定版本。</Text>
              {recent.map(item => <View key={item.anchor.origin} style={styles.card}><Text style={styles.hint}>{originLabel[item.anchor.origin]} · {item.title}</Text>
                {action('仅查这一个任务', () => selectAnchor(item), false, changing)}</View>)}
              {versions.map(version => <Pressable key={version} accessibilityRole="button" style={styles.choice} disabled={changing} onPress={() => void selectScope(version)}><Text style={styles.body}>{scope.kind === 'version' && !scope.followLatest && scope.through === version ? '✓ ' : ''}已看到 {version}</Text></Pressable>)}
            </> : null}
            {panel === 'scope-update' ? (() => {
              const update = pendingStoryScopeUpdate(versions, scopePreference);
              return update ? <>
                <Text style={styles.body}>新增了剧情版本 {update.latest}。你的默认检索范围目前截至 {update.through}。</Text>
                <Text style={styles.hint}>跟随最新版本会同时更新当前对话和新对话，可能涉及剧透。仅更新默认范围时，已有对话保持不变。</Text>
                {action('始终跟随最新版本', () => void selectScope(null), false, changing)}
                {action(`保持当前范围 · 截至 ${update.through}`, () => void acknowledgeScopeUpdate(false), false, changing)}
                {action(`更新默认范围 · ${update.latest}`, () => void acknowledgeScopeUpdate(true), true, changing)}
              </> : <Text style={styles.hint}>剧情范围已更新。</Text>;
            })() : null}
            {panel === 'preference' ? <>
              <BrowserStoryMemoryPanel account={account} command={memoryCommand} changing={changing} setChanging={setChanging} action={action} />
              {editingPreference ? <>
                <Text style={styles.hint}>清空后保存即可删除通用对话偏好。</Text>
                <FormInput accessibilityLabel="通用对话偏好"
                  multiline value={preferenceDraft} editable={!changing} maxLength={240} style={styles.input} onChangeText={setPreferenceDraft} />
                {action('保存通用偏好', () => {
                  setChanging(true);
                  setPanelError('');
                  const next = preferenceDraft.trim();
                  void saveStoryPreference(account, next, preference).then(() => { setPreference(next); setEditingPreference(false); })
                    .catch(error => setPanelError(reportStoryUiError(error, '保存偏好失败。'))).finally(() => setChanging(false));
                }, true, changing)}
              </> : <View style={styles.preferenceRow}>
                <Text style={[styles.label, {fontSize: 16}]}>通用对话偏好</Text>
                <ChatIcon icon="create-outline" label="编辑通用对话偏好" onPress={() => void editPreference()} disabled={changing} />
              </View>}
            </> : null}
            {panelError ? <Text accessibilityLiveRegion="polite" style={styles.error}>{panelError}</Text> : null}
          </FormScrollView>
        </View>
      </KeyboardViewport>
    </Modal>
    {archiveSource?.archiveCategory && <Modal visible animationType="slide" onRequestClose={() => setArchiveSource(null)}>
      <SafeAreaView style={styles.screen}>
        <GameSettingTextReaderPanel header={<></>} entryId={archiveSource.itemId} category={archiveSource.archiveCategory}
          language={archiveLanguage} onLanguageChange={setArchiveLanguage} japaneseEnabled={archiveLanguage === 'ja'}
          onBack={() => { setArchiveSource(null); return true; }} />
      </SafeAreaView>
    </Modal>}
  </KeyboardViewport>;
}
