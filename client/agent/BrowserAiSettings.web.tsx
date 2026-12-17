import { SettingToggle, SheetCloseButton } from '../components/SettingsControls';
import { KeyboardViewport, FormScrollView, FormInput } from '../components/KeyboardViewport';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { Linking, Platform, ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useAppTheme, useThemeStyles } from '../components/AppThemeProvider';
import { borderRadius, spacing, surfaceRadius, typography, type ThemePalette } from '../theme';
import {
  BrowserAiConfigError, clearBrowserAiConfig, DEFAULT_AI_BASE_URL, DEFAULT_AI_MODEL,
  readBrowserAiPreview, saveBrowserAiConfig, type BrowserAiPreview,
} from './browser-ai-credential';
import { clearStoryModelResponseCache } from './browser-story-model-cache';
import { getReadingProgressSnapshot, subscribeReadingProgress } from '../lib/reading-progress';
import { readStoryDiagnosticStats, clearStoryDiagnostics, STORY_DIAGNOSTIC_LIMITS } from './browser-story-history.web';

const getAccount = () => getReadingProgressSnapshot().account;

export default function BrowserAiSettings() {
  const account = useSyncExternalStore(subscribeReadingProgress, getAccount, getAccount);
  return <DeepSeekSettings key={account} account={account} />;
}

function DeepSeekSettings({ account }: { account: string | null }) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { colors } = useAppTheme();
  const styles = useThemeStyles(createStyles);
  const [saved, setSaved] = useState<BrowserAiPreview | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [key, setKey] = useState('');
  const [showHelp, setShowHelp] = useState(false);
  const [confirm, setConfirm] = useState<'remove' | 'cache' | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  function applyConfig(value: BrowserAiPreview | null) {
    setSaved(value);
    setEnabled(value?.enabled ?? false);
    setKey('');
    setLoadFailed(false);
  }

  useEffect(() => {
    let active = true;
    if (!account) {
      setLoading(false);
      setError('请登录后再设置 AI。');
      return;
    }
    void readBrowserAiPreview().then(value => {
      if (active) applyConfig(value);
    }).catch(caught => {
      if (active) {
        setError(caught instanceof BrowserAiConfigError ? caught.message : '无法读取本机配置，请检查本地存储权限。');
        setLoadFailed(true);
      }
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [attempt, account]);

  // Refresh a clean form after another tab changes the configuration. A
  // draft stays intact and the write checks its original revision.
  useEffect(() => {
    if (!account || loading || saving || confirm || key || enabled !== (saved?.enabled ?? false)) return;
    if (Platform.OS !== 'web') return;
    let active = true;
    function refresh() {
      // A keyboard or password manager can return focus to this very field.
      // Keep the form mounted and reject stale writes via the saved revision.
      const editing = () => document.activeElement?.matches('input,textarea');
      if (editing()) return;
      void readBrowserAiPreview().then(next => {
        if (!active || editing() || next?.revision === saved?.revision) return;
        setError('');
        setMessage('');
        applyConfig(next);
      }).catch(error => {
        if (active) setError(error instanceof BrowserAiConfigError ? error.message : '无法刷新本机设置，请重新打开 AI 设置。');
      });
    }
    window.addEventListener('focus', refresh);
    return () => { active = false; window.removeEventListener('focus', refresh); };
  }, [account, loading, saving, confirm, key, enabled, saved]);

  function dismissFeedback() {
    setError('');
    setMessage('');
    setConfirm(null);
  }

  async function update(operation: 'save' | 'disable' | 'remove' | 'cache') {
    if (saving) return;
    setSaving(true);
    dismissFeedback();
    try {
      if (operation === 'remove') {
        await clearBrowserAiConfig(saved?.revision);
        applyConfig(null);
        setMessage('已关闭 AI 并清除本机配置。');
      } else if (operation === 'cache') {
        await clearStoryModelResponseCache();
        setMessage('已清除模型回复缓存。下次提问将重新请求模型。');
      } else {
        const draft = { baseUrl: DEFAULT_AI_BASE_URL, model: DEFAULT_AI_MODEL,
          key: operation === 'save' ? key : '', enabled: operation === 'save' };
        applyConfig(await saveBrowserAiConfig(draft, saved?.revision));
        setMessage(draft.enabled ? 'AI 已开启，配置已加密保存在本机。' : 'AI 已关闭，配置保留在本机。');
      }
    } catch (caught) {
      setError(caught instanceof BrowserAiConfigError ? caught.message : '操作失败，请检查设备存储权限后重试。');
    } finally {
      setSaving(false);
    }
  }

  function toggle(next: boolean) {
    dismissFeedback();
    if (!next && saved?.enabled) void update('disable');
    else setEnabled(next);
    if (!next) setKey('');
  }

  function back() {
    if (router.canGoBack()) router.back();
    else router.replace('/settings');
  }

  const hasChanges = !saved?.enabled || Boolean(key);
  const primaryDisabled = saving || !account || (!key.trim() && (!saved || Boolean(key))) || !hasChanges;

  return <KeyboardViewport style={[styles.screen, { paddingTop: insets.top }]}>
    <View style={styles.header}>
      <Pressable accessibilityRole="button" accessibilityLabel="返回" onPress={back} style={styles.backButton}>
        <Ionicons name="arrow-back" size={20} color={colors.primaryDark} />
      </Pressable>
      <Text accessibilityRole="header" style={styles.headerTitle}>AI</Text>
      <Pressable accessibilityRole="button" accessibilityLabel="AI 使用与隐私说明"
        style={styles.iconAction} onPress={() => setShowHelp(true)}>
        <Ionicons aria-hidden name="help-circle-outline" size={21} color={colors.primaryDark} />
      </Pressable>
    </View>
    {showHelp ? <ProviderKeyHelp onClose={() => setShowHelp(false)} /> : null}
    <FormScrollView keyboardShouldPersistTaps="handled"
      contentContainerStyle={[styles.content, { paddingBottom: Math.max(insets.bottom, spacing.xl) }]}>
      {loading ? <ActivityIndicator accessibilityLabel="正在读取本机配置" color={colors.primary} style={styles.loader} /> : <>
        <View style={styles.card}>
          <View style={styles.row}>
            <View style={styles.icon}><Ionicons name="sparkles-outline" size={21} color={colors.primaryDark} /></View>
            <View style={styles.copy}>
              <Text style={styles.title}>DeepSeek</Text>
              <Text style={styles.hint}>{loadFailed ? '本机配置暂不可用' : enabled && !saved?.enabled
                ? '同意并开启后生效' : saved?.enabled ? '已开启 · deepseek-flash' : '可选 · 关闭不影响学习'}</Text>
            </View>
            <SettingToggle label=" DeepSeek" value={enabled} onChange={toggle} disabled={!account || saving || loadFailed} />
          </View>
          {enabled ? <>
            <View style={styles.field}>
              <Text style={styles.label}>API Key</Text>
              <FormInput accessibilityLabel="API Key" autoCapitalize="none" autoCorrect={false} autoComplete="off"
                secureTextEntry editable={!saving} value={key} onChangeText={value => { dismissFeedback(); setKey(value); }}
                placeholder={saved ? saved.maskedKey : '输入自己的 DeepSeek API Key'}
                placeholderTextColor={colors.mutedForeground} style={styles.input} />
              {saved ? <Text style={styles.hint}>留空沿用已保存的 Key。</Text> : null}
            </View>
          </> : saved ? <Text style={styles.hint}>已保存 {saved.model} · {saved.maskedKey}</Text> : null}
          <View style={styles.privacy}>
            <Ionicons name="lock-closed-outline" size={16} color={colors.primaryDark} />
            <Text style={[styles.hint, styles.grow]}>本应用不收费。DeepSeek 可能按用量计费。Key 仅在本机加密保存，关闭即撤回授权，清除配置可删除 Key。</Text>
          </View>
          {enabled && !saved?.enabled && <View style={styles.field}>
            <Text style={styles.hint}>为回答问题和批改练习，设备将直接向 DeepSeek 发送 Key、提问或作答、相关对话、学习资料和已启用的记忆与偏好。请勿输入敏感信息。</Text>
            <Pressable accessibilityRole="button" onPress={() => setShowHelp(true)}><Text style={styles.link}>AI 使用与隐私说明</Text></Pressable>
          </View>}
          {enabled ? <View style={styles.actions}>
            <Pressable accessibilityRole="button" disabled={primaryDisabled} onPress={() => void update('save')}
              style={[styles.primaryButton, primaryDisabled && styles.disabled]}>
              <Text style={styles.primaryText}>{saving ? '正在保存…' : saved?.enabled ? '保存更改' : '同意并开启'}</Text>
            </Pressable>
            {hasChanges ? <Pressable accessibilityRole="button" disabled={saving} style={styles.textButton}
              onPress={() => { dismissFeedback(); applyConfig(saved); }}><Text style={styles.link}>{saved?.enabled ? '取消更改' : '暂不开启'}</Text></Pressable> : null}
          </View> : null}
          {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
          {loadFailed ? <Pressable accessibilityRole="button" disabled={saving} style={styles.textButton}
            onPress={() => { dismissFeedback(); setLoading(true); setAttempt(value => value + 1); }}><Text style={styles.link}>重新读取</Text></Pressable> : null}
          {message ? <Text accessibilityLiveRegion="polite" style={styles.success}>{message}</Text> : null}
        </View>
        {saved || loadFailed ? <View style={styles.card}>
          <Text style={styles.title}>本机数据</Text>
          <Text style={styles.hint}>设备最多缓存 500 条模型回复。清除密钥不会删除对话或缓存。</Text>
          {confirm ? <>
            <Text style={styles.label}>{confirm === 'remove' ? '确定撤回授权并删除本机的 DeepSeek API Key？'
              : '确定清除模型回复缓存？已保存的配置和对话记录会保留。'}</Text>
            <View style={styles.actions}>
              <Pressable accessibilityRole="button" disabled={saving} onPress={() => void update(confirm)} style={styles.removeButton}>
                <Text style={styles.removeText}>确认清除</Text>
              </Pressable>
              <Pressable accessibilityRole="button" disabled={saving} onPress={() => setConfirm(null)} style={styles.textButton}>
                <Text style={styles.link}>取消</Text>
              </Pressable>
            </View>
          </> : <View style={styles.actions}>
            <Pressable accessibilityRole="button" disabled={saving} onPress={() => setConfirm('cache')} style={styles.textButton}>
              <Text style={styles.link}>清除本机模型缓存</Text>
            </Pressable>
            <Pressable accessibilityRole="button" disabled={saving} onPress={() => setConfirm('remove')} style={styles.textButton}>
              <Text style={styles.removeText}>清除配置</Text>
            </Pressable>
          </View>}
        </View> : null}
        {account ? <StoryDiagnosticSettings key={account} account={account} /> : null}
      </>}
    </FormScrollView>
  </KeyboardViewport>;
}

function ProviderKeyHelp({ onClose }: { onClose: () => void }) {
  const [error, setError] = useState('');
  const { colors } = useAppTheme();
  const styles = useThemeStyles(createStyles);
  return <Modal transparent visible animationType="fade" onRequestClose={onClose}>
    <View style={styles.helpBackdrop}>
      <Pressable accessible={false} style={StyleSheet.absoluteFill} onPress={onClose} />
      <View style={[styles.card, styles.helpCard]}>
        <View style={styles.row}>
          <Text accessibilityRole="header" style={[styles.title, styles.grow]}>AI 使用与隐私说明</Text>
          <SheetCloseButton label="关闭帮助" onPress={onClose} />
        </View>
        <ScrollView contentContainerStyle={styles.helpBody}>
          {!!error && <Text accessibilityRole="alert" style={{color: colors.error}}>{error}</Text>}
          <Text style={styles.label}>DeepSeek · deepseek-flash</Text>
          <Text style={styles.hint}>AI 是可选的学习辅助功能。已有 DeepSeek API Key 的用户可在本机设置。原语单词不收取 AI 使用费，调用可能消耗你在 DeepSeek 的额度。请妥善保管密钥。</Text>
          <Text style={styles.label}>数据与授权</Text>
          <Text style={styles.hint}>同意后，设备在你发起问答、练习或重试时直接向杭州深度求索人工智能基础技术研究有限公司发送密钥和本次所需内容，包括输入、相关对话、剧情和设定摘录、练习题及已启用的记忆与偏好。一次提问可能涉及多次调用。密钥不上传至原语单词服务器。</Text>
          <Pressable accessibilityRole="link" onPress={() => void Linking.openURL('https://cdn.deepseek.com/policies/zh-CN/deepseek-open-platform-privacy-policy.html').catch(() => setError('无法打开隐私政策，请检查网络。'))}><Text style={styles.link}>DeepSeek 开放平台隐私政策 ↗</Text></Pressable>
          <Text style={styles.hint}>关闭 AI 后停止新的调用。清除配置会删除本账号在本机保存的密钥。已发送的数据由 DeepSeek 按其政策处理。本机历史、记忆和缓存可分别管理。</Text>
          <Text style={styles.label}>生成内容与反馈</Text>
          <Text style={styles.hint}>回答由 AI 生成，可能有误，请对照原文核实。回答及其副本会标明来源，分享图片还包含文件标识。请保留这些标识，不得删除、篡改、伪造或隐匿。发现不当回答可点回答下的举报按钮。</Text>
        </ScrollView>
      </View>
    </View>
  </Modal>;
}

function StoryDiagnosticSettings({ account }: { account: string }) {
  const styles = useThemeStyles(createStyles);
  const [confirm, setConfirm] = useState(false);
  const [stats, setStats] = useState<Awaited<ReturnType<typeof readStoryDiagnosticStats>>>();
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [clearing, setClearing] = useState(false);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let active = true;
    setStats(undefined);
    setError('');
    void readStoryDiagnosticStats(account).then(value => {
      if (active) setStats(value);
    }).catch(() => {
      if (active) setError('无法读取处理记录，请关闭其他旧版页面后重试。');
    });
    return () => { active = false; };
  }, [account, revision]);

  async function clear() {
    if (clearing || !confirm) return;
    setClearing(true);
    setError('');
    try {
      await clearStoryDiagnostics(account);
      setMessage('已清除当前账号的处理详情。');
      setConfirm(false);
      setRevision(value => value + 1);
    } catch {
      setError('清除处理详情失败，请重试。');
    } finally {
      setClearing(false);
    }
  }

  const limits = STORY_DIAGNOSTIC_LIMITS;
  const size = stats && (stats.bytes < 1024 ? stats.bytes + ' B' : stats.bytes < 1024 * 1024
    ? (stats.bytes / 1024).toFixed(1) + ' KiB' : (stats.bytes / (1024 * 1024)).toFixed(2) + ' MiB');
  return <View style={styles.card}>
    <View style={styles.row}>
      <Text style={[styles.title, styles.grow]}>对话处理详情</Text>
      {stats ? <Text style={styles.hint}>{stats.count} 轮 · {size}</Text> : null}
    </View>
    <Text style={styles.hint}>当前账号的工具记录和模型上下文在本机保留 {limits.days} 天，最多 {limits.turns} 轮或 {limits.bytes / (1024 * 1024)} MiB。达到上限时优先移除较早的记录。</Text>
    {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
    {message ? <Text accessibilityLiveRegion="polite" style={styles.success}>{message}</Text> : null}
    {!stats ? error ? <Pressable accessibilityRole="button" style={styles.textButton} onPress={() => setRevision(value => value + 1)}>
      <Text style={styles.link}>重新读取</Text>
    </Pressable> : <ActivityIndicator accessibilityLabel="正在读取处理记录" />
      : confirm ? <>
        <Text style={styles.label}>清除后无法恢复处理详情。对话正文、出处、用量、记忆和模型缓存都会保留。</Text>
        <View style={styles.actions}>
          <Pressable accessibilityRole="button" disabled={clearing} style={styles.removeButton} onPress={() => void clear()}>
            <Text style={styles.removeText}>{clearing ? '正在清除…' : '确认清除处理详情'}</Text>
          </Pressable>
          <Pressable accessibilityRole="button" disabled={clearing} style={styles.textButton} onPress={() => { setConfirm(false); setError(''); }}>
            <Text style={styles.link}>取消</Text>
          </Pressable>
        </View>
      </> : stats.count ? <Pressable accessibilityRole="button" style={styles.textButton}
        onPress={() => { setConfirm(true); setMessage(''); }}>
        <Text style={styles.link}>清除处理详情</Text>
      </Pressable> : null}
  </View>;
}

const createStyles = (colors: ThemePalette) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  header: { minHeight: 58, flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.md, gap: spacing.sm, backgroundColor: colors.surface, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  backButton: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center', borderRadius: borderRadius.full, backgroundColor: colors.muted },
  headerTitle: { color: colors.foreground, fontSize: typography.sizes.lg, fontWeight: typography.weights.bold },
  iconAction: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  helpBackdrop: { flex: 1, backgroundColor: '#0006', padding: spacing.md, alignItems: 'center', justifyContent: 'center' },
  helpCard: { width: '100%', maxWidth: 460, maxHeight: '92%', gap: spacing.sm },
  helpBody: { gap: spacing.md },
  content: { width: '100%', maxWidth: 680, alignSelf: 'center', padding: spacing.md, gap: spacing.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  icon: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center', borderRadius: borderRadius.lg, backgroundColor: colors.primarySoft },
  copy: { flex: 1, gap: 2 },
  grow: { flex: 1 },
  title: { color: colors.foreground, fontSize: typography.sizes.lg, fontWeight: typography.weights.bold },
  loader: { marginTop: spacing['2xl'] },
  card: { padding: spacing.lg, gap: spacing.md, borderRadius: surfaceRadius.card, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  hint: { color: colors.mutedForeground, fontSize: typography.sizes.sm, lineHeight: 21 },
  label: { color: colors.foreground, fontSize: typography.sizes.sm, fontWeight: typography.weights.semibold },
  field: { gap: spacing.xs },
  privacy: { flexDirection: 'row', gap: spacing.xs, alignItems: 'flex-start' },
  input: { minHeight: 44, paddingHorizontal: spacing.md, borderWidth: 1, borderColor: colors.border, borderRadius: borderRadius.md, backgroundColor: colors.background, color: colors.foreground, fontSize: typography.sizes.base },
  actions: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: spacing.md },
  primaryButton: { minHeight: 44, justifyContent: 'center', paddingHorizontal: spacing.lg, borderRadius: borderRadius.md, backgroundColor: colors.primary },
  primaryText: { color: colors.primaryForeground, fontSize: typography.sizes.sm, fontWeight: typography.weights.semibold },
  textButton: { minHeight: 36, justifyContent: 'center', alignSelf: 'flex-start' },
  link: { color: colors.primaryDark, fontSize: typography.sizes.sm, fontWeight: typography.weights.semibold },
  removeButton: { minHeight: 44, justifyContent: 'center', paddingHorizontal: spacing.lg, borderRadius: borderRadius.md, backgroundColor: colors.errorLight },
  removeText: { color: colors.error, fontSize: typography.sizes.sm, fontWeight: typography.weights.semibold },
  error: { color: colors.error, fontSize: typography.sizes.sm, lineHeight: 20 },
  success: { color: colors.success, fontSize: typography.sizes.sm },
  disabled: { opacity: 0.5 },
});
