import { FeedbackModal } from '../components/FeedbackModal';
import { ChatIcon, CopyMessage } from './ChatIcon';
import { useRef, useState, type ReactNode, type RefObject } from 'react';
import { ActivityIndicator, FlatList, Pressable, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useAppTheme, useThemeStyles } from '../components/AppThemeProvider';
import { AnswerText } from './AnswerText';
import { StorySharePreview } from './StorySharePreview';
import type { StoryTrace } from './StoryActivity.web';
import { STORY_TURN_PAGE_SIZE } from './browser-story-history.web';
import { storyReplyLanguage } from './story-language';
import { storyFailureMessage } from './story-failure';
import { isStoryTurnComplete, type StoryTurn } from './story-agent';
import type { ReadingPracticeContext } from './reading-tutor';
import { createStyles } from './story-chat-styles.web';
import type { useStoryConversation } from './useStoryConversation.web';
import type { useStoryRequest } from './useStoryRequest.web';

type Props = {
  session: ReturnType<typeof useStoryConversation>;
  request: ReturnType<typeof useStoryRequest>;
  list: RefObject<FlatList<StoryTurn> | null>;
  setTrace: (trace: StoryTrace) => void;
  empty: ReactNode;
};

export function StoryTimeline({ session, request, list, setTrace, empty }: Props) {
  const styles = useThemeStyles(createStyles);
  const { colors } = useAppTheme();
  const { turns, thread, practice, access, loading, beforePosition, loadOlder, loadingOlder, followReply, scrollToLatest } = session;
  const { activeId, busy, unsaved } = request;
  const measurements = useRef({ content: 0, viewport: 0 });
  const previousPage = useRef<{ first?: string; height: number } | null>(null);

  return loading ? <ActivityIndicator color={colors.primary} style={styles.loader} accessibilityLabel="正在读取对话" /> : <FlatList
    ref={list} key={thread} data={turns} keyExtractor={turn => turn.id!}
    style={styles.list} contentContainerStyle={styles.timeline} initialNumToRender={STORY_TURN_PAGE_SIZE}
    keyboardShouldPersistTaps="handled"
    ListHeaderComponent={<>
      {practice ? <PracticePrompt key={thread} item={practice} answered={turns.some(isStoryTurnComplete)} /> : null}
      {beforePosition !== null ? <Pressable accessibilityRole="button" disabled={busy || !!unsaved} style={styles.control}
        onPress={() => {
          previousPage.current = { first: turns[0].id, height: measurements.current.content };
          void loadOlder();
        }}>
        <Text style={styles.link}>{loadingOlder ? '正在读取…' : '加载更早的消息'}</Text>
      </Pressable> : null}
    </>}
    ListEmptyComponent={activeId || practice || !access ? null : <>{empty}</>}
    onLayout={event => { measurements.current.viewport = event.nativeEvent.layout.height; }}
    onScroll={({ nativeEvent: { contentOffset, contentSize, layoutMeasurement } }) => {
      if (activeId) followReply.current = contentSize.height - layoutMeasurement.height - contentOffset.y <= 2;
    }}
    onContentSizeChange={(_width, height) => {
      measurements.current.content = height;
      if (scrollToLatest.current) {
        scrollToLatest.current = false;
        previousPage.current = null;
        // Use measured content rather than a stale pending bubble's estimate.
        list.current?.scrollToOffset({ offset: height, animated: false });
      } else if (previousPage.current && turns[0]?.id !== previousPage.current.first) {
        // Show the most recent screen of older messages, adjacent to the
        // previous page, instead of jumping to the start of the entire thread.
        const offset = Math.max(0, height - previousPage.current.height - measurements.current.viewport);
        previousPage.current = null;
        list.current?.scrollToOffset({ offset, animated: false });
      }
    }}
    renderItem={({ item }) => <ConversationTurn item={item} request={request} setTrace={setTrace} />}
  />;
}

function ConversationTurn({ item, request, setTrace }: Pick<Props, 'request' | 'setTrace'> & { item: StoryTurn }) {
  const router = useRouter();
  const styles = useThemeStyles(createStyles);
  const { colors } = useAppTheme();
  const { step, busy, unsaved, send } = request;
  const [reporting, setReporting] = useState(false);
  const [preview, setPreview] = useState(false);
  function action(label: string, onPress: () => void, primary = false, disabled = false) {
    return <Pressable accessibilityRole="button" onPress={onPress} disabled={disabled}
      style={[styles.control, primary && styles.primary, disabled && styles.disabled]}>
      <Text style={primary ? styles.primaryText : styles.link}>{label}</Text>
    </Pressable>;
  }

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
    <View style={styles.questionMeta}><Text style={styles.hint}>{formatTurnTime(item.createdAt)}</Text><CopyMessage text={item.question} english={english} /></View>
    <Text selectable style={styles.question}>{item.question}</Text>
    <View style={styles.assistant}>
      <View style={styles.assistantMeta}>
        <Ionicons aria-hidden name={item.status === 'failed' && failureKind !== 'stopped' ? 'alert-circle' : 'sparkles-outline'} size={17}
          color={item.status === 'failed' && failureKind !== 'stopped' ? colors.error : colors.primaryDark} />
        <Text style={styles.assistantLabel}>{english ? 'AI-generated · DeepSeek' : 'AI 生成 · DeepSeek'}</Text>
        <Text style={styles.hint}>{formatTurnTime(item.updatedAt ?? item.createdAt)}</Text>
        {!pending && <ChatIcon icon="pulse-outline" label={english ? 'Activity details' : '处理过程详情'}
          onPress={() => setTrace({ id: item.id, kind: 'tools' })} />}
      </View>
      {pending && <Pressable accessibilityRole="button" accessibilityLabel={english ? 'Activity details' : '处理过程详情'}
        onPress={() => setTrace({ id: item.id, kind: 'tools' })} style={styles.detailButton}>
        <ActivityIndicator size="small" color={colors.primary} />
        <Text accessibilityLiveRegion="polite" style={styles.detailText}>{step}</Text>
      </Pressable>}
      {item === unsaved?.turn ? <Text style={styles.error}>本轮消息尚未保存到本地历史。</Text> : null}
      {failed ? <>
        <Text accessibilityLiveRegion="polite" style={styles.answer}>{storyFailureMessage(failureKind, language)}</Text>
        <View style={styles.row}>
          {failureKind === 'credential' || failureKind === 'configuration'
            ? action(english ? 'AI settings' : '检查 AI 设置', () => router.push('/ai-settings')) : null}
          {failureKind !== 'filtered' && action(english ? 'Retry' : '重试', () => void send(item), true, busy || !!unsaved)}
        </View>
      </> : pending ? null : <>
        <AnswerText text={item.reply} sources={allSources} english={english} style={styles.answer}
          onSource={sourceIndex => setTrace({ id: item.id, kind: 'sources', sourceIndex })} />
        <View style={styles.row}>
          <CopyMessage text={item.reply} english={english} answer />
          <ChatIcon icon="flag-outline" label={english ? 'Report AI answer' : '举报 AI 回答'} onPress={() => setReporting(true)} />
          <ChatIcon icon="share-social-outline" label={english ? 'Share image' : '分享图片'} onPress={() => setPreview(true)} />
          {allSources.length > 0 && <ChatIcon icon="book-outline" label={sourcesLabel} count={allSources.length}
            onPress={() => setTrace({ id: item.id, kind: 'sources' })} />}
        </View>
        {reporting && <FeedbackModal visible reportTitle={english ? 'Report DeepSeek AI answer' : '举报 DeepSeek 生成内容'} locale={english ? 'en' : 'zh'} onClose={() => setReporting(false)} />}
        {preview ? <StorySharePreview turn={item} english={english} onClose={() => setPreview(false)} /> : null}
      </>}
    </View>
  </View>;
}

function formatTurnTime(timestamp?: number) {
  return Number.isFinite(timestamp) && timestamp
    ? new Date(timestamp).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) : '历史记录';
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
