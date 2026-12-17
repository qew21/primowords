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
import { RADEON_BASE_URL, RADEON_MODEL, WEB_MODEL_SERVICES } from './model-services';
import { draftBaseUrl, isLocalRadeonPreview, suggestedModel } from './radeon-preview.web';
import { clearStoryModelResponseCache } from './browser-story-model-cache';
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
    const unsupported = value?.baseUrl === RADEON_BASE_URL && !isLocalRadeonPreview();
    if (unsupported) setError('之前保存的本机服务在此应用不可用，请重新选择服务并填写对应的密钥。');
    setEnabled(unsupported || (value?.enabled ?? false));
    setBaseUrl(unsupported ? DEFAULT_AI_BASE_URL : value?.baseUrl ?? DEFAULT_AI_BASE_URL);
    setModel(unsupported ? DEFAULT_AI_MODEL : value?.model ?? DEFAULT_AI_MODEL);
    setKey('');
    setLoadFailed(false);
  }

  useEffect(() => {
    let active = true;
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
  }, [attempt]);

  // Refresh a clean form after another tab changes the configuration. A
  // draft stays intact and the write checks its original revision.
  useEffect(() => {
    if (loading || saving || confirm || key || enabled !== (saved?.enabled ?? false)
      || baseUrl !== (saved?.baseUrl ?? DEFAULT_AI_BASE_URL) || model !== (saved?.model ?? DEFAULT_AI_MODEL)) return;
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
      setError(caught instanceof BrowserAiConfigError ? caught.message : '操作失败，请检查设备存储权限后重试。');
    } finally {
      setSaving(false);
    }
  }

  function toggle(next: boolean) {
    dismissFeedback();
    if (saved && !(next && saved.baseUrl === RADEON_BASE_URL && !isLocalRadeonPreview())) {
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
  const provider = WEB_MODEL_SERVICES.find(item => item.baseUrl === address);
  const sameService = saved && address === saved.baseUrl;
  const radeon = address === RADEON_BASE_URL;
  const localPreview = isLocalRadeonPreview();
  const wrongModel = localPreview && radeon && model.trim() === DEFAULT_AI_MODEL;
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
    const selected = url ? address === url && model === name : !radeon && (!provider || model !== provider.model);
    return <Pressable key={url} accessibilityRole="button" accessibilityState={{ selected }} disabled={saving || selected}
      style={[styles.preset, selected && styles.selectedPreset]} onPress={() => changeService(url, name)}>
      <Ionicons name={selected ? 'radio-button-on' : 'radio-button-off'} size={17} color={selected ? colors.primary : colors.mutedForeground} />
      <Text style={styles.link}>{label}</Text>
    </Pressable>;
  }

  return <KeyboardViewport style={[styles.screen, { paddingTop: insets.top }]}>
    <View style={styles.header}>
      <Pressable accessibilityRole="button" accessibilityLabel="返回" onPress={back} style={styles.backButton}>
        <Ionicons name="arrow-back" size={20} color={colors.primaryDark} />
      </Pressable>
      <Text accessibilityRole="header" style={styles.headerTitle}>AI</Text>
      <Pressable accessibilityRole="button" accessibilityLabel="如何获取 API Key"
        style={styles.iconAction} onPress={() => setShowHelp(true)}>
        <Ionicons aria-hidden name="help-circle-outline" size={21} color={colors.primaryDark} />
      </Pressable>
    </View>
    {showHelp ? <ProviderKeyHelp provider={provider} saved={!!saved} onClose={() => setShowHelp(false)} /> : null}
    <FormScrollView keyboardShouldPersistTaps="handled"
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
            <SettingToggle label=" AI" value={enabled} onChange={toggle} disabled={saving || loadFailed} />
          </View>
          {enabled ? <>
            <View style={styles.field}>
              <Text style={styles.label}>模型服务</Text>
              <View style={styles.presets}>
                {WEB_MODEL_SERVICES.map(item => preset(item.label, item.baseUrl, item.model))}
                {localPreview && preset('AMD Radeon', RADEON_BASE_URL, RADEON_MODEL)}
                {preset('自定义', '', '')}
              </View>
            </View>
            <View style={styles.field}>
              <Text style={styles.label}>服务地址（Base URL）</Text>
              <FormInput accessibilityLabel="服务地址" autoCapitalize="none" autoCorrect={false} keyboardType="url"
                editable={!saving} value={baseUrl} onChangeText={value => changeService(value, suggestedModel(value, model))}
                placeholder={baseUrl ? DEFAULT_AI_BASE_URL : 'https://…/v1'} placeholderTextColor={colors.mutedForeground} style={styles.input} />
              {radeon ? !localPreview && <Text accessibilityRole="alert" style={styles.error}>
                此服务仅支持本机转发，请选择其他服务。
              </Text> : <Text style={styles.hint}>支持可从设备直连的 OpenAI 兼容服务，自动补全 /chat/completions。剧情问答需要工具调用和 JSON 输出。</Text>}
            </View>
            <View style={styles.field}>
              <Text style={styles.label}>模型名称</Text>
              <FormInput accessibilityLabel="模型名称" autoCapitalize="none" autoCorrect={false} editable={!saving}
                value={model} onChangeText={value => { dismissFeedback(); setModel(value); }} placeholder={radeon ? RADEON_MODEL : provider?.model ?? '填写模型 ID'}
                placeholderTextColor={colors.mutedForeground} style={styles.input} />
              {wrongModel ? <Text accessibilityRole="alert" style={styles.error}>
                当前模型名属于 DeepSeek 直连服务。点上方「AMD Radeon」可改用 {RADEON_MODEL}。
              </Text> : null}
            </View>
            <View style={styles.field}>
              <Text style={styles.label}>API Key</Text>
              <FormInput accessibilityLabel="API Key" autoCapitalize="none" autoCorrect={false} autoComplete="off"
                secureTextEntry editable={!saving} value={key} onChangeText={value => { dismissFeedback(); setKey(value); }}
                placeholder={saved && sameService ? saved.maskedKey : '粘贴服务商提供的 API Key'}
                placeholderTextColor={colors.mutedForeground} style={styles.input} />
              {saved ? <Text style={styles.hint}>{sameService
                ? '留空沿用已保存的 Key。' : '更改服务地址后，请重新填写对应的 Key。'}</Text> : null}
            </View>
          </> : saved ? <Text style={styles.hint}>已保存 {saved.model} · {saved.maskedKey}</Text> : null}
          <View style={styles.privacy}>
            <Ionicons name="lock-closed-outline" size={16} color={colors.primaryDark} />
            <Text style={[styles.hint, styles.grow]}>API Key 加密保存在当前设备，不上传至本应用的线上服务器。{radeon
              ? '发送时，由这台电脑上的预览进程将 Key 和本次所需内容转发给 AMD。预览进程不保存密钥或对话。'
              : '发送时，设备会将 Key 和本次所需内容直接发给你指定的服务商。'}</Text>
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
          <Text style={styles.hint}>设备最多缓存 500 条模型回复。清除应用数据会同时移除配置和对话记录。</Text>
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
    </FormScrollView>
  </KeyboardViewport>;
}

function ProviderKeyHelp({ provider, saved, onClose }: { provider?: typeof WEB_MODEL_SERVICES[number]; saved: boolean; onClose: () => void }) {
  const [error, setError] = useState('');
  const { colors } = useAppTheme();
  const styles = useThemeStyles(createStyles);
  return <Modal transparent visible animationType="fade" onRequestClose={onClose}>
    <View style={styles.helpBackdrop}>
      <Pressable accessible={false} style={StyleSheet.absoluteFill} onPress={onClose} />
      <View style={[styles.card, styles.helpCard]}>
        <View style={styles.row}>
          <Text accessibilityRole="header" style={[styles.title, styles.grow]}>获取 {provider?.label} API Key</Text>
          <SheetCloseButton label="关闭帮助" onPress={onClose} />
        </View>
        <ScrollView contentContainerStyle={styles.helpBody}>
          {!!error && <Text accessibilityRole="alert" style={{color: colors.error}}>{error}</Text>}
          <Text style={styles.hint}>API Key 就像密码，请勿分享。模型调用可能产生费用，请确认账户余额。</Text>
          <View style={styles.step}>
            <Text style={styles.number}>1</Text>
            <Text style={styles.instruction}>打开 {provider ? Platform.OS !== 'web' ? <Text accessibilityRole="link" style={{color: colors.primaryDark}} onPress={() => void Linking.openURL(provider.consoleUrl).catch(e => setError(String(e)))}>{provider.label} 开放平台 ↗</Text> : <a href={provider.consoleUrl} target="_blank"
              rel="noopener noreferrer" style={{ color: colors.primaryDark, fontWeight: 600 }}>{provider.label} 开放平台 ↗</a> : "服务商的控制台"}，注册或登录。</Text>
          </View>
          <View style={styles.step}>
            <Text style={styles.number}>2</Text>
            <Text style={styles.instruction}>在「API keys」里创建密钥，名称可填「原语单词」。创建后立即复制密钥。</Text>
          </View>
          <View style={styles.step}>
            <Text style={styles.number}>3</Text>
            <Text style={styles.instruction}>回到这里启用 AI，确认已选服务及模型。把密钥粘贴到「API Key」，点「{saved ? '保存更改' : '保存并开启'}」。</Text>
          </View>
          <View style={[styles.privacy, styles.helpPrivacy]}>
            <Ionicons aria-hidden name="lock-closed-outline" size={16} color={colors.primaryDark} />
            <Text style={[styles.hint, styles.grow]}>密钥在当前设备加密保存，不上传到原语单词的线上服务器。用此预设提问时，设备将密钥和必要内容直接发给所选服务商。</Text>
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
  preset: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.sm, minWidth: 118, flexBasis: '30%', flexGrow: 1, minHeight: 42, borderRadius: borderRadius.md, borderWidth: 1, borderColor: colors.border },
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
