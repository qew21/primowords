import { useEffect, useState, type ReactNode } from 'react';
import { ActivityIndicator, BackHandler, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LEGAL_CONTACT_EMAIL, LEGAL_OPERATOR_NAME } from '../../shared/legal';
import siteConfig from '../../shared/public-site-config.json';
import { acceptCurrentPrivacyPolicy, hasCurrentPrivacyConsent } from '../lib/privacy-consent';
import { borderRadius, spacing, typography, type ThemePalette } from '../theme';
import { useAppTheme, useThemeStyles } from './AppThemeProvider';
import { LegalDocumentView } from './LegalDocumentView';

// Keep startup preparation, update requests and all account screens unmounted
// until this installation has explicitly accepted the current bundled policy.
export function PrivacyGate({ children, publicReadOnly = false }: { children: ReactNode; publicReadOnly?: boolean }) {
  const styles = useThemeStyles(createStyles);
  const { colors } = useAppTheme();
  const insets = useSafeAreaInsets();
  const [state, setState] = useState<'checking' | 'prompt' | 'accepted'>('checking');
  const [reading, setReading] = useState(false);
  const [declined, setDeclined] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (publicReadOnly) return;
    let active = true;
    void hasCurrentPrivacyConsent().then((accepted) => {
      if (active) setState(accepted ? 'accepted' : 'prompt');
    }).catch((reason: unknown) => {
      if (!active) return;
      setError(reason instanceof Error ? reason.message : '无法读取隐私确认记录，请重试。');
      setState('prompt');
    });
    return () => { active = false; };
  }, [attempt, publicReadOnly]);

  useEffect(() => {
    if (!reading) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      setReading(false);
      return true;
    });
    return () => subscription.remove();
  }, [reading]);

  const accept = async () => {
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      await acceptCurrentPrivacyPolicy();
      setState('accepted');
    } catch (reason: unknown) {
      setError(reason instanceof Error ? `无法保存隐私确认：${reason.message}。请重试。` : '无法保存隐私确认，请重试。');
    } finally {
      setSaving(false);
    }
  };

  if (publicReadOnly || state === 'accepted') return children;
  if (reading) return <LegalDocumentView locale="zh" type="privacy" onBack={() => setReading(false)} />;
  return <View style={styles.screen}>
    <ScrollView contentContainerStyle={[styles.content, { paddingTop: insets.top + spacing.xl, paddingBottom: insets.bottom + spacing.xl }]}>
      <Text style={styles.brand}>{siteConfig.productNameZh}</Text>
      <Text style={styles.tagline}>让每个单词都有来处</Text>
      {state === 'checking' ? <View style={styles.checking}>
        <ActivityIndicator color={colors.primary} />
        <Text style={styles.secondary}>正在读取本机隐私确认记录…</Text>
      </View> : <View accessibilityViewIsModal style={styles.card}>
        <Text accessibilityRole="header" style={styles.title}>隐私政策提示</Text>
        <Text style={styles.paragraph}>欢迎使用{siteConfig.productNameZh}。开始使用前，请仔细阅读《隐私政策》，了解我们如何处理和保护你的个人信息。</Text>
        <TouchableOpacity accessibilityRole="link" onPress={() => setReading(true)} style={styles.policyLink}>
          <Text style={styles.linkText}>阅读《隐私政策》</Text><Text style={styles.linkText}>›</Text>
        </TouchableOpacity>
        <Text style={styles.paragraph}>账号服务需要邮箱和验证信息；学习同步会保存进度、收藏和偏好。任务文本与搜索使用本地资料，音频按需下载。</Text>
        <Text style={styles.identity}>运营主体：{LEGAL_OPERATOR_NAME}{'\n'}联系邮箱：{LEGAL_CONTACT_EMAIL}</Text>
        {declined ? <Text accessibilityLiveRegion="polite" style={styles.notice}>你尚未同意隐私政策，应用不会开始登录、同步或检查更新。你仍可阅读政策，之后再决定是否继续。</Text> : null}
        {error ? <View style={styles.errorBox}>
          <Text accessibilityLiveRegion="assertive" style={styles.error}>{error}</Text>
          <TouchableOpacity accessibilityRole="button" onPress={() => { setError(null); setState('checking'); setAttempt((value) => value + 1); }}><Text style={styles.linkText}>重新检查</Text></TouchableOpacity>
        </View> : null}
        <TouchableOpacity accessibilityRole="button" disabled={saving} onPress={() => { void accept(); }} style={[styles.acceptButton, saving && styles.disabled]}>
          <Text style={styles.acceptText}>{saving ? '正在保存…' : '同意并继续'}</Text>
        </TouchableOpacity>
        <TouchableOpacity accessibilityRole="button" disabled={saving} onPress={() => setDeclined(true)} style={styles.declineButton}>
          <Text style={styles.secondary}>暂不同意</Text>
        </TouchableOpacity>
      </View>}
    </ScrollView>
  </View>;
}

const createStyles = (colors: ThemePalette) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { flexGrow: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: spacing.lg },
  brand: { color: colors.foreground, fontSize: typography.sizes['3xl'], fontWeight: typography.weights.bold, marginBottom: spacing.xs },
  tagline: { color: colors.mutedForeground, fontSize: typography.sizes.base, marginBottom: spacing.xl },
  checking: { gap: spacing.md, alignItems: 'center' },
  card: { width: '100%', maxWidth: 440, backgroundColor: colors.surface, borderRadius: borderRadius.xl, borderWidth: 1, borderColor: colors.border, padding: spacing.lg, gap: spacing.md },
  title: { color: colors.foreground, fontSize: typography.sizes.xl, fontWeight: typography.weights.semibold },
  paragraph: { color: colors.foreground, fontSize: typography.sizes.base, lineHeight: 26 },
  policyLink: { minHeight: 48, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', backgroundColor: colors.primarySoft, borderRadius: borderRadius.md, paddingHorizontal: spacing.md },
  linkText: { color: colors.primaryDark, fontSize: typography.sizes.base, lineHeight: 24, fontWeight: typography.weights.semibold },
  identity: { color: colors.mutedForeground, fontSize: typography.sizes.sm, lineHeight: 23 },
  notice: { color: colors.foreground, backgroundColor: colors.muted, padding: spacing.md, borderRadius: borderRadius.md, fontSize: typography.sizes.sm, lineHeight: 23 },
  errorBox: { gap: spacing.sm },
  error: { color: colors.error, fontSize: typography.sizes.sm, lineHeight: 23 },
  acceptButton: { minHeight: 48, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primary, borderRadius: borderRadius.md },
  acceptText: { color: colors.primaryForeground, fontSize: typography.sizes.base, fontWeight: typography.weights.semibold },
  declineButton: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  secondary: { color: colors.mutedForeground, fontSize: typography.sizes.sm, lineHeight: 22 },
  disabled: { opacity: 0.6 },
});
