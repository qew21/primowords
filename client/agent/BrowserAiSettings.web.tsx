import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useAppTheme, useThemeStyles } from '../components/AppThemeProvider';
import { borderRadius, spacing, surfaceRadius, typography, type ThemePalette } from '../theme';
import { clearDeepSeekApiKey, readDeepSeekApiKeyPreview, saveDeepSeekApiKey } from './browser-ai-credential.web';
import { clearStoryModelResponseCache } from './browser-story-model-cache.web';

const errorText = (error: unknown) => error instanceof Error ? error.message : '无法读取或保存本机配置，请重试。';

export default function BrowserAiSettings() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { colors } = useAppTheme();
  const styles = useThemeStyles(createStyles);
  const [preview, setPreview] = useState<string | null>(null);
  const [key, setKey] = useState('');
  const [editing, setEditing] = useState(false);
  const [confirmRemoval, setConfirmRemoval] = useState(false);
  const [confirmCacheClear, setConfirmCacheClear] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => {
    let active = true;
    void readDeepSeekApiKeyPreview().then(value => {
      if (!active) return;
      setPreview(value);
      setEditing(!value);
    }).catch(caught => {
      if (active) {
        setError(errorText(caught));
        setEditing(true);
      }
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, []);

  async function save() {
    if (saving) return;
    setSaving(true);
    setError('');
    setMessage('');
    try {
      setPreview(await saveDeepSeekApiKey(key));
      setKey('');
      setEditing(false);
      setConfirmRemoval(false);
      setMessage('已加密保存到当前浏览器。');
    } catch (caught) {
      setError(errorText(caught));
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (saving) return;
    setSaving(true);
    setError('');
    setMessage('');
    try {
      await clearDeepSeekApiKey();
      setPreview(null);
      setKey('');
      setEditing(true);
      setConfirmRemoval(false);
      setMessage('已清除本机配置。');
    } catch (caught) {
      setError(errorText(caught));
    } finally {
      setSaving(false);
    }
  }

  async function clearCache() {
    if (saving) return;
    setSaving(true);
    setError('');
    setMessage('');
    try {
      await clearStoryModelResponseCache();
      setConfirmCacheClear(false);
      setMessage('已清除本机模型回复缓存；下次相同问题会重新请求模型。');
    } catch (caught) {
      setError(errorText(caught));
    } finally {
      setSaving(false);
    }
  }

  function back() {
    if (router.canGoBack()) router.back();
    else router.replace('/settings');
  }

  return <View style={[styles.screen, { paddingTop: insets.top }]}>
    <View style={styles.header}>
      <Pressable accessibilityRole="button" accessibilityLabel="返回" onPress={back} style={styles.backButton}>
        <Ionicons name="arrow-back" size={20} color={colors.primaryDark} />
      </Pressable>
      <Text accessibilityRole="header" style={styles.headerTitle}>AI 服务</Text>
    </View>
    <ScrollView contentContainerStyle={[styles.content, { paddingBottom: Math.max(insets.bottom, spacing.xl) }]}>
      <View style={styles.intro}>
        <View style={styles.icon}><Ionicons name="sparkles-outline" size={22} color={colors.primaryDark} /></View>
        <View style={styles.introCopy}>
          <Text style={styles.title}>DeepSeek 对话</Text>
          <Text style={styles.subtitle}>剧情伴学使用 DeepSeek 模型</Text>
        </View>
      </View>
      {loading ? <ActivityIndicator accessibilityLabel="正在读取本机配置" color={colors.primary} style={styles.loader} /> : <View style={styles.card}>
        <Text style={styles.cardTitle}>DeepSeek API Key</Text>
        <Text style={styles.hint}>Key 加密保存在当前浏览器的 IndexedDB。模型请求由浏览器直接发送给 DeepSeek，不经过本项目服务器。相同模型、提示词和上下文会复用本机最近 500 条回复缓存；缓存不保存 Key 原文或完整提示词。</Text>
        {preview && !editing ? <>
          <View style={styles.savedBox}>
            <Text style={styles.label}>当前配置</Text>
            <Text selectable style={styles.maskedKey}>{preview}</Text>
            <Text style={styles.model}>deepseek-flash</Text>
          </View>
          {!confirmRemoval ? <View style={styles.actions}>
            <Pressable accessibilityRole="button" disabled={saving} onPress={() => { setKey(''); setEditing(true); setConfirmRemoval(false); setMessage(''); setError(''); }} style={styles.primaryButton}>
              <Text style={styles.primaryText}>更换 Key</Text>
            </Pressable>
            <Pressable accessibilityRole="button" disabled={saving} onPress={() => setConfirmRemoval(true)} style={styles.removeButton}>
              <Text style={styles.removeText}>清除配置</Text>
            </Pressable>
          </View> : <View style={styles.confirmBox}>
            <Text style={styles.error}>确定清除当前浏览器保存的 Key？此操作不会影响 DeepSeek 账户。</Text>
            <View style={styles.actions}>
              <Pressable accessibilityRole="button" disabled={saving} onPress={() => void remove()} style={styles.removeButton}>
                <Text style={styles.removeText}>{saving ? '正在清除…' : '确认清除'}</Text>
              </Pressable>
              <Pressable accessibilityRole="button" disabled={saving} onPress={() => setConfirmRemoval(false)} style={styles.secondaryButton}>
                <Text style={styles.secondaryText}>取消</Text>
              </Pressable>
            </View>
          </View>}
          {!confirmCacheClear ? <Pressable accessibilityRole="button" disabled={saving} onPress={() => setConfirmCacheClear(true)} style={styles.secondaryButton}>
            <Text style={styles.secondaryText}>清除本机模型缓存</Text>
          </Pressable> : <View style={styles.confirmBox}>
            <Text style={styles.hint}>仅清除最近 500 条模型回复缓存，不会删除 API Key 或对话记录。</Text>
            <View style={styles.actions}>
              <Pressable accessibilityRole="button" disabled={saving} onPress={() => void clearCache()} style={styles.removeButton}>
                <Text style={styles.removeText}>{saving ? '正在清除…' : '确认清除缓存'}</Text>
              </Pressable>
              <Pressable accessibilityRole="button" disabled={saving} onPress={() => setConfirmCacheClear(false)} style={styles.secondaryButton}>
                <Text style={styles.secondaryText}>取消</Text>
              </Pressable>
            </View>
          </View>}
        </> : <>
          <View style={styles.field}>
            <Text style={styles.label}>{preview ? '新的 API Key' : 'API Key'}</Text>
            <TextInput
              accessibilityLabel="DeepSeek API Key"
              placeholder="粘贴 DeepSeek API Key"
              placeholderTextColor={colors.mutedForeground}
              value={key}
              onChangeText={setKey}
              autoCapitalize="none"
              autoCorrect={false}
              secureTextEntry
              maxLength={256}
              editable={!saving}
              style={styles.input}
            />
          </View>
          <View style={styles.actions}>
            <Pressable accessibilityRole="button" disabled={saving || !key.trim()} onPress={() => void save()} style={[styles.primaryButton, (saving || !key.trim()) && styles.disabled]}>
              <Text style={styles.primaryText}>{saving ? '正在加密保存…' : preview ? '保存新 Key' : '加密并保存'}</Text>
            </Pressable>
            {preview ? <Pressable accessibilityRole="button" disabled={saving} onPress={() => { setKey(''); setEditing(false); setError(''); setMessage(''); }} style={styles.secondaryButton}>
              <Text style={styles.secondaryText}>取消</Text>
            </Pressable> : null}
          </View>
        </>}
        {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
        {message ? <Text accessibilityLiveRegion="polite" style={styles.success}>{message}</Text> : null}
      </View>}
      <Text style={styles.footnote}>清除浏览器站点数据也会移除此配置。请勿在不可信的浏览器环境保存 API Key。</Text>
    </ScrollView>
  </View>;
}

const createStyles = (colors: ThemePalette) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  header: { minHeight: 58, flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.md, gap: spacing.sm, backgroundColor: colors.surface, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  backButton: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center', borderRadius: borderRadius.full, backgroundColor: colors.muted },
  headerTitle: { color: colors.foreground, fontSize: typography.sizes.lg, fontWeight: typography.weights.bold },
  content: { width: '100%', maxWidth: 760, alignSelf: 'center', padding: spacing.xl, gap: spacing.lg },
  intro: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  icon: { width: 46, height: 46, alignItems: 'center', justifyContent: 'center', borderRadius: borderRadius.lg, backgroundColor: colors.primarySoft },
  introCopy: { gap: 3 },
  title: { color: colors.foreground, fontSize: typography.sizes['2xl'], fontWeight: typography.weights.bold },
  subtitle: { color: colors.mutedForeground, fontSize: typography.sizes.sm },
  loader: { marginTop: spacing['2xl'] },
  card: { padding: spacing.xl, gap: spacing.md, borderRadius: surfaceRadius.card, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  cardTitle: { color: colors.foreground, fontSize: typography.sizes.lg, fontWeight: typography.weights.bold },
  hint: { color: colors.mutedForeground, fontSize: typography.sizes.sm, lineHeight: 21 },
  savedBox: { padding: spacing.md, gap: spacing.xs, borderRadius: borderRadius.md, backgroundColor: colors.background, borderWidth: 1, borderColor: colors.border },
  label: { color: colors.foreground, fontSize: typography.sizes.sm, fontWeight: typography.weights.semibold },
  maskedKey: { color: colors.foreground, fontSize: typography.sizes.base, letterSpacing: 0.5 },
  model: { color: colors.mutedForeground, fontSize: typography.sizes.xs },
  field: { gap: spacing.xs },
  input: { minHeight: 48, paddingHorizontal: spacing.md, borderWidth: 1, borderColor: colors.border, borderRadius: borderRadius.md, backgroundColor: colors.background, color: colors.foreground, fontSize: typography.sizes.base },
  actions: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: spacing.sm },
  primaryButton: { minHeight: 44, justifyContent: 'center', paddingHorizontal: spacing.lg, borderRadius: borderRadius.md, backgroundColor: colors.primary },
  primaryText: { color: colors.primaryForeground, fontSize: typography.sizes.sm, fontWeight: typography.weights.semibold },
  secondaryButton: { minHeight: 44, justifyContent: 'center', paddingHorizontal: spacing.lg, borderRadius: borderRadius.md, backgroundColor: colors.primarySoft },
  secondaryText: { color: colors.primaryDark, fontSize: typography.sizes.sm, fontWeight: typography.weights.semibold },
  removeButton: { minHeight: 44, justifyContent: 'center', paddingHorizontal: spacing.lg, borderRadius: borderRadius.md, backgroundColor: colors.errorLight },
  removeText: { color: colors.error, fontSize: typography.sizes.sm, fontWeight: typography.weights.semibold },
  confirmBox: { gap: spacing.sm },
  error: { color: colors.error, fontSize: typography.sizes.sm, lineHeight: 20 },
  success: { color: colors.success, fontSize: typography.sizes.sm },
  disabled: { opacity: 0.5 },
  footnote: { color: colors.mutedForeground, fontSize: typography.sizes.xs, lineHeight: 18 },
});
