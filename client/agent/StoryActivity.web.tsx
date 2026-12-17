import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { useThemeStyles } from '../components/AppThemeProvider';
import { readStoryDiagnostics } from './browser-story-history.web';
import { formatStoryTurnCacheStatus, formatStoryTurnUsage, type StorySource, type StoryTurn } from './story-agent';
import { storyFailureMessage } from './story-failure';
import { storyToolName } from './story-chat-helpers.web';
import { createStyles } from './story-chat-styles.web';

export type StoryTrace = {
  id: StoryTurn['id'];
  kind: 'tools' | 'context' | 'sources';
  sourceIndex?: number;
};

type Details = Pick<StoryTurn, 'tools' | 'requests'>;
type ActivityState = { status: 'loading' | 'error' | 'expired' } | { status: 'ready'; details: Details };

function useActivity(account: string, thread: string, turn: StoryTurn, live: boolean) {
  const [state, setState] = useState<ActivityState>({ status: 'loading' });
  const [revision, setRevision] = useState(0);
  const retry = () => setRevision(value => value + 1);
  const id = turn.id;
  useEffect(() => {
    if (live) return;
    if (!id) { setState({ status: 'error' }); return; }
    let active = true;
    setState({ status: 'loading' });
    void readStoryDiagnostics(account, thread, id).then(details => {
      if (active) setState(details ? { status: 'ready', details } : { status: 'expired' });
    }).catch(() => {
      if (active) setState({ status: 'error' });
    });
    // A different tab may have cleared this account's diagnostic history.
    globalThis.addEventListener?.('focus', retry);
    return () => {
      active = false;
      globalThis.removeEventListener?.('focus', retry);
    };
  }, [account, thread, id, revision, live]);
  const details = live ? turn : state.status === 'ready' ? state.details : undefined;
  return { details, status: state.status, retry };
}

export function StoryActivity({ account, thread, turn, live, context, english, onToggle }: {
  account: string; thread: string; turn: StoryTurn; live: boolean; context: boolean; english: boolean; onToggle: () => void;
}) {
  const styles = useThemeStyles(createStyles);
  const { details, status, retry } = useActivity(account, thread, turn, live);
  const cache = formatStoryTurnCacheStatus(turn.usage);
  const usage = formatStoryTurnUsage(turn.usage);
  const button = (label: string, onPress: () => void) => <Pressable accessibilityRole="button" style={styles.control} onPress={onPress}>
    <Text style={styles.link}>{label}</Text>
  </Pressable>;

  return <>
    {cache ? <Text selectable style={styles.hint}>{cache}</Text> : null}
    {usage ? <Text selectable style={styles.hint}>{usage}</Text> : null}
    {!details ? status === 'loading' ? <ActivityIndicator accessibilityLabel={english ? 'Loading activity' : '正在读取处理记录'} />
      : status === 'error' ? <>
        <Text accessibilityRole="alert" style={styles.error}>{english ? 'Could not load activity.' : '暂时无法读取处理记录。'}</Text>
        <View style={styles.row}>{button(english ? 'Retry' : '重新读取', retry)}</View>
      </> : <Text style={styles.hint}>{english
        ? 'Detailed activity is no longer stored on this device. Your conversation and sources are still available.'
        : '本机未保留本轮工具和上下文详情。对话和出处仍可查看。'}</Text>
      : context ? <>
        <View style={styles.row}>{button(english ? 'Back to activity' : '返回处理过程', onToggle)}</View>
        <Text style={styles.hint}>{turn.provider} · {turn.model}</Text>
        {details.requests.map((messages, index) => <View key={index} style={styles.card}>
          <Text style={styles.label}>{english ? 'Model request ' + (index + 1) : '第 ' + (index + 1) + ' 次模型请求'}</Text>
          <Text selectable style={styles.body}>{JSON.stringify(messages.filter((message, position) =>
            position < 2 || message.role !== 'user').map(message => {
            if (message.role !== 'tool' || !message.content) return message;
            try { if (!JSON.parse(message.content)?.error) return message; } catch { return message; }
            return { ...message, content: storyFailureMessage('unknown', english ? 'en' : 'zh') };
          }), null, 2)}</Text>
        </View>)}
      </> : <>
        {details.tools.length ? details.tools.map((tool, index) => <StoryToolCard key={index} tool={tool} english={english} />)
          : <Text style={styles.hint}>{english ? 'No tool results yet.' : '本轮没有检索记录。'}</Text>}
        {details.requests.length ? <View style={styles.row}>{button(english ? 'Model context' : '本轮上下文', onToggle)}</View> : null}
      </>}
  </>;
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
