import { SettingToggle } from '../components/SettingsControls';
import { FormInput } from '../components/KeyboardViewport';
import { useEffect, useState, type ReactNode } from 'react';
import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { ChatIcon } from './ChatIcon';
import { randomUUID } from 'expo-crypto';
import { useAppTheme, useThemeStyles } from '../components/AppThemeProvider';
import { lookupLocalGenshinTerm } from '../lib/quest-content-store';
import { borderRadius, spacing, type ThemePalette } from '../theme';
import { memoryErrorMessage, readStoryMemory, removeStoryMemoryEntry, saveStoryMemoryEntry, setStoryMemoryEnabled } from './browser-story-history.web';
import { normalizeStoryMemoryText, STORY_MEMORY_TEXT_LIMIT, storyInterestTopic, storyMemoryTextKey, type StoryMemory, type StoryMemoryCommand, type StoryMemoryEntry, type StoryMemoryKind } from './story-memory';

const labels = { interest: '剧情兴趣', english: '英语学习偏好' };
const placeholders = { interest: '例如：我对蒙德旧史感兴趣。', english: '例如：我希望每次只练一个英语表达。' };
const kinds: StoryMemoryKind[] = ['interest', 'english'];
type Draft = Pick<StoryMemoryEntry, 'kind' | 'text'> & { id?: string };

export function BrowserStoryMemoryPanel({ account, command, changing, setChanging, action }: {
  account: string;
  command: StoryMemoryCommand | null;
  changing: boolean;
  setChanging: (value: boolean) => void;
  action: (label: string, onPress: () => void, primary?: boolean, disabled?: boolean) => ReactNode;
}) {
  const styles = useThemeStyles(createStyles);
  const { colors } = useAppTheme();
  const [memory, setMemory] = useState<StoryMemory | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [draft, setDraft] = useState<Draft | null>(command?.action === 'save' ? { kind: command.kind, text: command.text } : null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [addedId, setAddedId] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    void readStoryMemory(account).then(next => {
      if (!active) return;
      setMemory(next);
      if (command?.action === 'delete') {
        const key = (text: string) => storyMemoryTextKey(command.kind === 'interest' ? storyInterestTopic(text) : text);
        const match = next.entries.find(entry => entry.kind === command.kind && key(entry.text) === key(command.text));
        if (match) setDeleteId(match.id);
        else setNotice(`请在「${labels[command.kind]}」中选择要删除的条目。`);
      }
    }).catch(caught => { if (active) setError(`读取跨会话记忆失败。${memoryErrorMessage(caught)}`); });
    return () => { active = false; };
  }, [account, attempt, command]);

  async function change(write: () => Promise<void>, afterWrite: () => void, success: string) {
    setChanging(true);
    setError('');
    setNotice('');
    try {
      await write();
      afterWrite();
      setNotice(success);
      try { setMemory(await readStoryMemory(account)); }
      catch (caught) {
        setMemory(null);
        setError(`更改已保存，读取更新后的记忆失败。${memoryErrorMessage(caught)}`);
      }
    } catch (caught) {
      setError(`无法更改跨会话记忆。${memoryErrorMessage(caught)}`);
    } finally { setChanging(false); }
  }

  function save() {
    if (!draft) return;
    const id = draft.id ?? randomUUID();
    const text = normalizeStoryMemoryText(draft.text);
    void change(async () => {
      const entity = draft.kind === 'interest' ? await lookupLocalGenshinTerm(storyInterestTopic(text), { requireUnique: true }) : null;
      await saveStoryMemoryEntry(account, { id, kind: draft.kind, text, entityId: entity?.id ?? null }, Boolean(draft.id));
    }, () => {
      setDraft(null);
      setAddedId(draft.id ? null : id);
    }, draft.id ? '记忆已更新。' : '已保存到跨会话记忆。');
  }

  function remove(id: string, undo = false) {
    void change(() => removeStoryMemoryEntry(account, id), () => {
      setDeleteId(null);
      if (draft?.id === id) setDraft(null);
      setAddedId(null);
    }, undo ? '已撤销保存。' : '已删除这条记忆。');
  }

  function edit(next: Draft) {
    setDraft(next);
    setDeleteId(null);
    setAddedId(null);
    setNotice('');
    setError('');
  }

  return <View style={styles.group}>
    {error ? <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text> : null}
    {notice ? <Text accessibilityLiveRegion="polite" style={styles.hint}>{notice}</Text> : null}
    {!memory ? error
      ? action('重新读取记忆', () => { setError(''); setAttempt(value => value + 1); }, false, changing)
      : <ActivityIndicator accessibilityLabel="正在读取跨会话记忆" color={colors.primary} />
      : <>
        <View style={styles.row}>
          <Text style={styles.label}>跨会话记忆</Text>
          <SettingToggle label="跨会话记忆" value={memory.enabled} disabled={changing}
            onChange={enabled => void change(
              () => setStoryMemoryEnabled(account, enabled), () => setAddedId(null),
              enabled ? '已恢复使用跨会话记忆。' : '已暂停使用跨会话记忆。',
            )} />
          {addedId ? action('撤销保存', () => remove(addedId, true), false, changing) : null}
        </View>
        {kinds.map(kind => <View key={kind} style={styles.group}>
          <View style={styles.row}>
            <Text accessibilityRole="header" style={styles.label}>{labels[kind]}</Text>
            <ChatIcon icon="create-outline" label={`编辑${labels[kind]}`} onPress={() => edit({ kind, text: '' })} disabled={changing || draft !== null || deleteId !== null} />
          </View>
          {draft?.kind === kind ? <View style={styles.item}>
            <FormInput accessibilityLabel={`${labels[kind]}内容`} placeholder={placeholders[kind]} placeholderTextColor={colors.mutedForeground}
              multiline value={draft.text} editable={!changing && !deleteId} maxLength={STORY_MEMORY_TEXT_LIMIT}
              style={styles.input} onChangeText={value => setDraft({ ...draft, text: value })} />
            <View style={styles.row}>
              {draft.id && deleteId === draft.id ? <>
                {action('确认删除记忆', () => remove(deleteId), true, changing)}
                {action('取消删除', () => setDeleteId(null), false, changing)}
              </> : <>
                {action('保存', save, true, changing || !draft.text.trim() || draft.text.length > STORY_MEMORY_TEXT_LIMIT)}
                {action('取消编辑', () => { setDraft(null); setError(''); }, false, changing)}
                {draft.id ? action('删除', () => setDeleteId(draft.id ?? null), false, changing) : null}
              </>}
            </View>
          </View> : null}
          {memory.entries.filter(entry => entry.kind === kind && (entry.id === deleteId || (draft?.kind === kind && !draft.id)) && entry.id !== draft?.id).map(entry =>
            <View key={entry.id} style={styles.item}>
              <TouchableOpacity accessibilityRole="button" accessibilityLabel={`编辑记忆：${entry.text}`}
                disabled={changing || !!draft?.text || deleteId !== null} onPress={() => edit(entry)}
                style={styles.entry}>
                <Text style={styles.text}>{entry.text}</Text>
              </TouchableOpacity>
              {deleteId === entry.id ? <View style={styles.row}>
                {action('确认删除记忆', () => remove(entry.id), true, changing)}
                {action('取消删除', () => setDeleteId(null), false, changing)}
              </View> : null}
            </View>)}
        </View>)}
      </>}
  </View>;
}

const createStyles = (colors: ThemePalette) => StyleSheet.create({
  group: { gap: spacing.sm },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: spacing.sm },
  entry: {minHeight: 36, justifyContent: 'center'},
  item: { padding: spacing.sm, gap: spacing.xs, borderRadius: borderRadius.md, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
  label: { color: colors.foreground, fontSize: 16, fontWeight: '600', marginRight: 'auto' },
  text: { color: colors.foreground, fontSize: 15, lineHeight: 22 },
  hint: { color: colors.mutedForeground, fontSize: 13, lineHeight: 19 },
  error: { color: colors.error, fontSize: 14, lineHeight: 20 },
  input: { minHeight: 48, borderWidth: 1, borderColor: colors.border, borderRadius: borderRadius.md,
    padding: spacing.sm, color: colors.foreground, fontSize: 15 },
});
