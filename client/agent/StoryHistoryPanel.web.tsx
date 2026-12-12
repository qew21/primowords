import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { useThemeStyles } from '../components/AppThemeProvider';
import { listStoryThreadPage, removeStoryThread, type StoryThread } from './browser-story-history.web';
import { reportStoryUiError } from './story-chat-helpers.web';
import { createStyles } from './story-chat-styles.web';
import type { useStoryConversation } from './useStoryConversation.web';

export function StoryHistoryPanel({ session }: { session: ReturnType<typeof useStoryConversation> }) {
  const { account, changing, setChanging, thread, threadUpdatedAt, startNew, openThread, setPanelError } = session;
  const styles = useThemeStyles(createStyles);
  const [threads, setThreads] = useState<StoryThread[]>([]);
  const [cursor, setCursor] = useState<StoryThread>();
  const [page, setPage] = useState<{ after?: StoryThread }>({});
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    setStatus('loading');
    setPanelError('');
    void listStoryThreadPage(account, page.after).then(result => {
      if (!active) return;
      setThreads(current => page.after ? [...current, ...result.threads] : result.threads);
      setCursor(result.hasMore ? result.threads.at(-1) : undefined);
      setStatus('ready');
    }).catch(error => {
      if (!active) return;
      setPanelError(reportStoryUiError(error, '暂时无法读取对话列表，请重试。'));
      setStatus('error');
    });
    return () => { active = false; };
  }, [account, page, setPanelError]);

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
  const action = (label: string, onPress: () => void) =>
    <Pressable accessibilityRole="button" onPress={onPress} disabled={changing || status === 'loading'} style={styles.control}>
      <Text style={styles.link}>{label}</Text>
    </Pressable>;

  return <>
    {threads.map(entry => <View key={entry.id} style={styles.card}>
      <Text style={styles.label}>{entry.title}</Text>
      <Text style={styles.hint}>{new Date(entry.updatedAt).toLocaleString()}</Text>
      {confirmDeleteId === entry.id ? <>
        <Text accessibilityLiveRegion="polite" style={styles.error}>删除「{entry.title}」及该对话的工具记录？</Text>
        <View style={styles.row}>
          {action('取消', () => { setConfirmDeleteId(null); setPanelError(''); })}
          {action('确认删除', () => void deleteThread(entry))}
        </View>
      </> : <View style={styles.row}>
        {entry.id === thread && entry.updatedAt === threadUpdatedAt
          ? <Text style={styles.hint}>当前对话</Text>
          : action(entry.id === thread ? '重新打开' : '继续对话', () => void openThread(entry.id))}
        {action('删除', () => { setConfirmDeleteId(entry.id); setPanelError(''); })}
      </View>}
    </View>)}
    {status === 'loading' ? <ActivityIndicator accessibilityLabel="正在读取历史对话" />
      : status === 'error' ? action('重新读取', () => setPage({ ...page }))
        : cursor ? action('加载更多对话', () => setPage({ after: cursor }))
          : !threads.length ? <Text style={styles.hint}>发送第一条消息后，对话就会出现在这里。</Text> : null}
  </>;
}
