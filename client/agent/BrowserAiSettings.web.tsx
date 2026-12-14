import { useEffect, useState, useSyncExternalStore } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useAppTheme, useThemeStyles } from '../components/AppThemeProvider';
import { borderRadius, spacing, surfaceRadius, typography, type ThemePalette } from '../theme';
import {
  BrowserAiConfigError, clearBrowserAiConfig, DEFAULT_AI_BASE_URL, DEFAULT_AI_MODEL,
  readBrowserAiPreview, saveBrowserAiConfig, type BrowserAiPreview,
} from './browser-ai-credential.web';
import { RADEON_BASE_URL, RADEON_MODEL } from './model-services';
import { draftBaseUrl, isLocalRadeonPreview, suggestedModel } from './radeon-preview.web';
import { clearStoryModelResponseCache } from './browser-story-model-cache.web';
import { getReadingProgressSnapshot, subscribeReadingProgress } from '../lib/reading-progress';
import { readStoryDiagnosticStats, clearStoryDiagnostics, STORY_DIAGNOSTIC_LIMITS } from './browser-story-history.web';

const getAccount = () => getReadingProgressSnapshot().account;

export default function BrowserAiSettings() {
  const account = useSyncExternalStore(subscribeReadingProgress, getAccount, getAccount);
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { colors } = useAppTheme();
  const styles = useThemeStyles(createStyles);
  const [saved, setSaved] = useState<BrowserAiPreview | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [baseUrl, setBaseUrl] = useState(DEFAULT_AI_BASE_URL);
  const [model, setModel] = useState(DEFAULT_AI_MODEL);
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
    setBaseUrl(value?.baseUrl ?? DEFAULT_AI_BASE_URL);
    setModel(value?.model ?? DEFAULT_AI_MODEL);
    setKey('');
    setLoadFailed(false);
  }

  useEffect(() => {
    let active = true;
    void readBrowserAiPreview().then(value => {
      if (active) applyConfig(value);
    }).catch(caught => {
      if (active) {
        setError(caught instanceof BrowserAiConfigError ? caught.message : '无法读取本机配置，请检查浏览器的站点存储权限。');
        setLoadFailed(true);
      }
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [attempt]);

  // Refresh a clean form after another tab changes the configuration. A
  // draft stays intact and the write checks its original revision.
  useEffect(() => {
    if (loading || saving || confirm || key || enabled !== (saved?.enabled ?? false)
      || baseUrl !== (saved?.baseUrl ?? DEFAULT_AI_BASE_URL) || model !== (saved?.model ?? DEFAULT_AI_MODEL)) return;
    function refresh() {
      setLoading(true);
      setError('');
      setMessage('');
      setAttempt(value => value + 1);
    }
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [loading, saving, confirm, key, enabled, saved, baseUrl, model]);

  function dismissFeedback() {
    setError('');
    setMessage('');
    setConfirm(null);
  }

  async function update(operation: 'save' | 'enable' | 'disable' | 'remove' | 'cache') {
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
        const draft = operation === 'save'
          ? { baseUrl, model, key, enabled: true }
          : { baseUrl: saved!.baseUrl, model: saved!.model, key: '', enabled: operation === 'enable' };
        applyConfig(await saveBrowserAiConfig(draft, saved?.revision));
        setMessage(draft.enabled ? 'AI 已开启，配置已加密保存在本机。' : 'AI 已关闭，配置保留在本机。');
      }
    } catch (caught) {
      setError(caught instanceof BrowserAiConfigError ? caught.message : '操作失败，请检查浏览器存储权限后重试。');
    } finally {
      setSaving(false);
    }
  }

  function toggle(next: boolean) {
    dismissFeedback();
    if (saved) {
      void update(next ? 'enable' : 'disable');
    } else {
      setEnabled(next);
      if (!next) setKey('');
    }
  }

  function back() {
    if (router.canGoBack()) router.back();
    else router.replace('/settings');
  }

  const address = draftBaseUrl(baseUrl);
  const sameService = saved && address === saved.baseUrl;
  const radeon = address === RADEON_BASE_URL;
  const localPreview = isLocalRadeonPreview();
  const wrongModel = radeon && model.trim() === DEFAULT_AI_MODEL;
  const canSave = Boolean(baseUrl.trim() && model.trim() && (key.trim() || sameService))
    && !wrongModel && (!radeon || localPreview);
  const hasChanges = !saved || baseUrl !== saved.baseUrl || model !== saved.model || Boolean(key);
  const primaryDisabled = saving || !canSave || !hasChanges;

  function changeService(value: string, nextModel: string) {
    dismissFeedback();
    if (!address || address !== draftBaseUrl(value)) setKey('');
    setBaseUrl(value);
    setModel(nextModel);
  }

  function preset(label: string, url: string, name: string) {
    const selected = address === url && model === name;
    return <Pressable accessibilityRole="button" accessibilityState={{ selected }} disabled={saving || selected}
      style={[styles.preset, selected && styles.selectedPreset]} onPress={() => changeService(url, name)}>
      {selected ? <Ionicons name="checkmark" size={16} color={colors.primaryDark} /> : null}
      <Text style={styles.link}>{label}</Text>
    </Pressable>;
  }

  return <View style={[styles.screen, { paddingTop: insets.top }]}>
    <View style={styles.header}>
      <Pressable accessibilityRole="button" accessibilityLabel="返回" onPress={back} style={styles.backButton}>
        <Ionicons name="arrow-back" size={20} color={colors.primaryDark} />
      </Pressable>
      <Text accessibilityRole="header" style={styles.headerTitle}>AI</Text>
      <Pressable accessibilityRole="button" accessibilityLabel="如何获取 DeepSeek API Key"
        style={styles.iconAction} onPress={() => setShowHelp(true)}>
        <Ionicons aria-hidden name="help-circle-outline" size={21} color={colors.primaryDark} />
      </Pressable>
    </View>
    {showHelp ? <DeepSeekKeyHelp saved={!!saved} onClose={() => setShowHelp(false)} /> : null}
    <ScrollView keyboardShouldPersistTaps="handled"
      contentContainerStyle={[styles.content, { paddingBottom: Math.max(insets.bottom, spacing.xl) }]}>
      {loading ? <ActivityIndicator accessibilityLabel="正在读取本机配置" color={colors.primary} style={styles.loader} /> : <>
        <View style={styles.card}>
          <View style={styles.row}>
            <View style={styles.icon}><Ionicons name="sparkles-outline" size={21} color={colors.primaryDark} /></View>
            <View style={styles.copy}>
              <Text style={styles.title}>启用 AI</Text>
              <Text style={styles.hint}>{loadFailed ? '本机配置暂不可用' : enabled && !saved
                ? '填写并保存服务配置后生效' : '在任务中提问，练习英语'}</Text>
            </View>
            <Switch accessibilityLabel="启用 AI" value={enabled} onValueChange={toggle} disabled={saving || loadFailed}
              trackColor={{ false: colors.border, true: colors.primary }} />
          </View>
          {enabled ? <>
            <View style={styles.field}>
              <Text style={styles.label}>服务预设</Text>
              <View style={styles.presets}>
                {preset('DeepSeek', DEFAULT_AI_BASE_URL, DEFAULT_AI_MODEL)}
                {preset('AMD Radeon', RADEON_BASE_URL, RADEON_MODEL)}
              </View>
            </View>
            <View style={styles.field}>
              <Text style={styles.label}>服务地址（Base URL）</Text>
              <TextInput accessibilityLabel="服务地址" autoCapitalize="none" autoCorrect={false} keyboardType="url"
                editable={!saving} value={baseUrl} onChangeText={value => changeService(value, suggestedModel(value, model))}
                placeholder={DEFAULT_AI_BASE_URL} placeholderTextColor={colors.mutedForeground} style={styles.input} />
              {radeon ? !localPreview && <Text accessibilityRole="alert" style={styles.error}>
                Radeon 需要本机预览。请在运行预览的电脑上打开本机地址，或更换服务。
              </Text> : <Text style={styles.hint}>支持可从浏览器直连的 OpenAI 兼容服务，自动补全 /chat/completions。剧情问答需要工具调用和 JSON 输出。</Text>}
            </View>
            <View style={styles.field}>
              <Text style={styles.label}>模型名称</Text>
              <TextInput accessibilityLabel="模型名称" autoCapitalize="none" autoCorrect={false} editable={!saving}
                value={model} onChangeText={value => { dismissFeedback(); setModel(value); }} placeholder={radeon ? RADEON_MODEL : DEFAULT_AI_MODEL}
                placeholderTextColor={colors.mutedForeground} style={styles.input} />
              {wrongModel ? <Text accessibilityRole="alert" style={styles.error}>
                当前模型名属于 DeepSeek 直连服务。点上方「AMD Radeon」可改用 {RADEON_MODEL}。
              </Text> : null}
            </View>
            <View style={styles.field}>
              <Text style={styles.label}>API Key</Text>
              <TextInput accessibilityLabel="API Key" autoCapitalize="none" autoCorrect={false} autoComplete="off"
                secureTextEntry editable={!saving} value={key} onChangeText={value => { dismissFeedback(); setKey(value); }}
                placeholder={saved && sameService ? saved.maskedKey : '粘贴服务商提供的 API Key'}
                placeholderTextColor={colors.mutedForeground} style={styles.input} />
              {saved ? <Text style={styles.hint}>{sameService
                ? '留空沿用已保存的 Key。' : '更改服务地址后，请重新填写对应的 Key。'}</Text> : null}
            </View>
          </> : saved ? <Text style={styles.hint}>已保存 {saved.model} · {saved.maskedKey}</Text> : null}
          <View style={styles.privacy}>
            <Ionicons name="lock-closed-outline" size={16} color={colors.primaryDark} />
            <Text style={[styles.hint, styles.grow]}>API Key 加密保存在当前浏览器，不上传至本应用的线上服务器。{radeon
              ? '发送时，由这台电脑上的预览进程将 Key 和本次所需内容转发给 AMD。预览进程不保存密钥或对话。'
              : '发送时，浏览器会将 Key 和本次所需内容直接发给你指定的服务商。'}</Text>
          </View>
          {enabled ? <View style={styles.actions}>
            <Pressable accessibilityRole="button" disabled={primaryDisabled} onPress={() => void update('save')}
              style={[styles.primaryButton, primaryDisabled && styles.disabled]}>
              <Text style={styles.primaryText}>{saving ? '正在保存…' : saved ? '保存更改' : '保存并开启'}</Text>
            </Pressable>
            {saved && hasChanges ? <Pressable accessibilityRole="button" disabled={saving} style={styles.textButton}
              onPress={() => { dismissFeedback(); applyConfig(saved); }}><Text style={styles.link}>取消更改</Text></Pressable> : null}
          </View> : null}
          {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
          {loadFailed ? <Pressable accessibilityRole="button" disabled={saving} style={styles.textButton}
            onPress={() => { dismissFeedback(); setLoading(true); setAttempt(value => value + 1); }}><Text style={styles.link}>重新读取</Text></Pressable> : null}
          {message ? <Text accessibilityLiveRegion="polite" style={styles.success}>{message}</Text> : null}
        </View>
        {saved || loadFailed ? <View style={styles.card}>
          <Text style={styles.title}>本机数据</Text>
          <Text style={styles.hint}>浏览器最多缓存 500 条模型回复。清除站点数据会同时移除配置和对话记录。</Text>
          {confirm ? <>
            <Text style={styles.label}>{confirm === 'remove' ? '确定关闭 AI 并删除本机保存的服务地址、模型和 API Key？'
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
    </ScrollView>
  </View>;
}

function DeepSeekKeyHelp({ saved, onClose }: { saved: boolean; onClose: () => void }) {
  const { colors } = useAppTheme();
  const styles = useThemeStyles(createStyles);
  return <Modal transparent visible animationType="fade" onRequestClose={onClose}>
    <View style={styles.helpBackdrop}>
      <Pressable accessible={false} style={StyleSheet.absoluteFill} onPress={onClose} />
      <View style={[styles.card, styles.helpCard]}>
        <View style={styles.row}>
          <Text accessibilityRole="header" style={[styles.title, styles.grow]}>获取 DeepSeek API Key</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="关闭帮助" style={styles.iconAction} onPress={onClose}>
            <Ionicons aria-hidden name="close" size={22} color={colors.mutedForeground} />
          </Pressable>
        </View>
        <ScrollView contentContainerStyle={styles.helpBody}>
          <Text style={styles.hint}>API Key 就像密码，请勿分享。DeepSeek 按用量收费，请确认账户余额。</Text>
          <View style={styles.step}>
            <Text style={styles.number}>1</Text>
            <Text style={styles.instruction}>打开 <a href="https://platform.deepseek.com/api_keys" target="_blank"
              rel="noopener noreferrer" style={{ color: colors.primaryDark, fontWeight: 600 }}>DeepSeek 开放平台 ↗</a>，注册或登录。</Text>
          </View>
          <View style={styles.step}>
            <Text style={styles.number}>2</Text>
            <Text style={styles.instruction}>在「API keys」里创建密钥，名称可填「原语单词」。创建后立即复制密钥。</Text>
          </View>
          <View style={styles.step}>
            <Text style={styles.number}>3</Text>
            <Text style={styles.instruction}>回到这里启用 AI，选「DeepSeek」。把密钥粘贴到「API Key」，点「{saved ? '保存更改' : '保存并开启'}」。</Text>
          </View>
          <View style={[styles.privacy, styles.helpPrivacy]}>
            <Ionicons aria-hidden name="lock-closed-outline" size={16} color={colors.primaryDark} />
            <Text style={[styles.hint, styles.grow]}>密钥在当前浏览器加密保存，不上传到原语单词的线上服务器。用此预设提问时，浏览器将密钥和必要内容直接发给 DeepSeek。</Text>
          </View>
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
  step: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  number: { color: colors.primaryDark, backgroundColor: colors.primarySoft, fontSize: 14, fontWeight: '600', textAlign: 'center', lineHeight: 24, width: 24, borderRadius: 12 },
  instruction: { flex: 1, color: colors.foreground, fontSize: 15, lineHeight: 24 },
  helpPrivacy: { backgroundColor: colors.muted, padding: spacing.md, borderRadius: borderRadius.md },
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
  presets: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  preset: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingHorizontal: spacing.md, minHeight: 38, borderRadius: borderRadius.full, borderWidth: 1, borderColor: colors.border },
  selectedPreset: { backgroundColor: colors.primarySoft, borderColor: colors.primary },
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
