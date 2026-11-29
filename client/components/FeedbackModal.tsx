import { useThemeStyles } from './AppThemeProvider';
import { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { launchImageLibraryAsync } from 'expo-image-picker';
import { submitFeedback } from '../lib/api';
import { getTranslation } from '../lib/i18n';
import { borderRadius, shadows, spacing, typography, type ThemePalette } from '../theme';
import type { AppLocale } from '../../shared/preferences';
import { FEEDBACK_ATTACHMENT_MAX_BYTES } from '../../shared/feedback-attachment';
import { useUpdateManager } from './UpdateProvider';
import { getRecentAppLogs, PERF_DEBUG_ENABLED } from '../lib/app-logger';
import { exportPersistentAppLogs } from '../lib/app-log-file';

const FEEDBACK_TYPES = [
  { value: 'bug', label: 'feedback.typeBug' },
  { value: 'feature', label: 'feedback.typeFeature' },
  { value: 'suggestion', label: 'feedback.typeSuggestion' },
  { value: 'other', label: 'feedback.typeOther' },
] as const;

export function FeedbackModal({
  visible,
  locale,
  onClose,
}: {
  visible: boolean;
  locale: AppLocale;
  onClose: () => void;
}) {
  const styles = useThemeStyles(createStyles);

  const [type, setType] = useState<(typeof FEEDBACK_TYPES)[number]['value']>('suggestion');
  const [typeMenuOpen, setTypeMenuOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [picking, setPicking] = useState(false);
  const [attachment, setAttachment] = useState<{
    name: string;
    body: Blob | { uri: string; name: string; type: string };
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [includeLogs, setIncludeLogs] = useState(false);
  const [logLineCount, setLogLineCount] = useState(0);
  const [exportingLogs, setExportingLogs] = useState(false);
  const [logExported, setLogExported] = useState(false);
  const { versionInfo } = useUpdateManager();
  const insets = useSafeAreaInsets();
  const t = (key: string) => getTranslation(locale, key);
  const selectedFeedbackType = FEEDBACK_TYPES.find((item) => item.value === type) ?? FEEDBACK_TYPES[2];

  // Email attachments keep the same short window in every build. Debug builds
  // can export the larger persisted log separately without overflowing email.
  const collectLogs = () => getRecentAppLogs();

  useEffect(() => {
    if (!visible) return;
    setTypeMenuOpen(false);
    setIncludeLogs(false);
    setLogExported(false);
    setNotice(null);
    setLogLineCount(collectLogs().length);
  }, [visible]);

  const exportLogs = async () => {
    setExportingLogs(true);
    setError(null);
    setLogExported(false);
    try {
      const uri = await exportPersistentAppLogs();
      if (uri) setLogExported(true);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Failed to export logs');
    } finally {
      setExportingLogs(false);
    }
  };

  const pickAttachment = async () => {
    setPicking(true);
    setError(null);
    try {
      const result = await launchImageLibraryAsync({
        mediaTypes: ['images', 'videos'],
        allowsMultipleSelection: false,
        quality: 1,
      });
      if (result.canceled) return;
      const asset = result.assets[0];
      const name = asset.fileName || asset.file?.name || (asset.type === 'video' ? 'video' : 'image');
      const size = asset.file?.size ?? asset.fileSize;
      if (typeof size !== 'number' || !Number.isSafeInteger(size) || size <= 0) {
        throw new Error(t('feedback.attachmentUnavailable'));
      }
      if (size !== undefined && size > FEEDBACK_ATTACHMENT_MAX_BYTES) throw new Error(t('feedback.attachmentTooLarge'));
      if (Platform.OS === 'web' && !asset.file) throw new Error(t('feedback.attachmentUnavailable'));
      setAttachment({
        name,
        body: asset.file ?? { uri: asset.uri, name, type: asset.mimeType || 'application/octet-stream' },
      });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('feedback.attachmentUnavailable'));
    } finally {
      setPicking(false);
    }
  };

  const submit = async () => {
    if (picking || submitting || !title.trim() || !content.trim()) return;
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const diagnosticLogs = includeLogs ? collectLogs().join('\n') : undefined;
      const result = await submitFeedback({
        type: type.trim(),
        title: title.trim(),
        content: content.trim(),
        appVersion: versionInfo.appVersion,
        buildNumber: versionInfo.buildNumber,
        platform: versionInfo.platform,
        channel: versionInfo.channel,
        diagnosticLogs,
      }, attachment?.body);
      if (result?.localMode === true) {
        setNotice('离线时无法发送反馈。');
        return;
      }
      setTitle('');
      setContent('');
      setAttachment(null);
      if (attachment && result?.notificationSent === false) {
        setNotice(t('feedback.attachmentSaved'));
        return;
      }
      onClose();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Failed to submit feedback');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <KeyboardAvoidingView style={styles.keyboard} behavior={Platform.OS === 'ios' ? 'padding' : 'height'} keyboardVerticalOffset={insets.top}>
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <ScrollView contentContainerStyle={[styles.scrollContent, { paddingBottom: insets.bottom + spacing.md }]} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          <Text style={styles.title}>{t('feedback.title')}</Text>
          {notice ? <Text accessibilityLiveRegion="polite" style={styles.notice}>{notice}</Text> : null}
          <Text style={styles.fieldLabel}>{t('feedback.typeLabel')}</Text>
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel={`${t('feedback.typeLabel')}: ${t(selectedFeedbackType.label)}`}
            accessibilityState={{ expanded: typeMenuOpen }}
            disabled={submitting}
            onPress={() => setTypeMenuOpen((open) => !open)}
            style={styles.typeSelector}
          >
            <Text style={styles.typeSelectorText}>{t(selectedFeedbackType.label)}</Text>
            <Text style={styles.typeSelectorChevron}>{typeMenuOpen ? '⌃' : '⌄'}</Text>
          </TouchableOpacity>
          {typeMenuOpen ? <View style={styles.typeOptions}>
            {FEEDBACK_TYPES.map((option, index) => {
              const selected = type === option.value;
              return <TouchableOpacity
                key={option.value}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                onPress={() => {
                  setType(option.value);
                  setTypeMenuOpen(false);
                }}
                style={[styles.typeOption, index === FEEDBACK_TYPES.length - 1 && styles.typeOptionLast, selected && styles.typeOptionSelected]}
              >
                <Text style={[styles.typeOptionText, selected && styles.typeOptionTextSelected]}>{t(option.label)}</Text>
                {selected ? <Text style={styles.typeOptionCheck}>✓</Text> : null}
              </TouchableOpacity>;
            })}
          </View> : null}
          <TextInput
            value={title}
            onChangeText={setTitle}
            style={styles.input}
            placeholder={t('feedback.titlePlaceholder')}
            accessibilityLabel={t('feedback.titlePlaceholder')}
            editable={!submitting}
            maxLength={200}
          />
          <TextInput value={content} onChangeText={setContent} style={[styles.input, styles.textarea]} multiline textAlignVertical="top" placeholder={t('feedback.contentPlaceholder')} />
          <View style={styles.attachment}>
            <TouchableOpacity accessibilityRole="button" style={styles.secondaryButton}
              disabled={picking || submitting} onPress={() => void pickAttachment()}>
              <Text style={styles.secondaryButtonText}>{t(picking ? 'feedback.pickingAttachment' : attachment ? 'feedback.replaceAttachment' : 'feedback.attachMedia')}</Text>
            </TouchableOpacity>
            {attachment ? <View style={styles.attachmentRow}>
              <Text style={[styles.logNotice, styles.attachmentName]} numberOfLines={1}>{attachment.name}</Text>
              <TouchableOpacity accessibilityRole="button" onPress={() => setAttachment(null)} disabled={picking || submitting}>
                <Text style={styles.secondaryButtonText}>{t('feedback.removeAttachment')}</Text>
              </TouchableOpacity>
            </View> : <Text style={styles.logNotice}>{t('feedback.attachmentLimit')}</Text>}
          </View>
          <TouchableOpacity
            accessibilityRole="checkbox"
            accessibilityState={{ checked: includeLogs }}
            onPress={() => {
              const logs = collectLogs();
              setLogLineCount(logs.length);
              setIncludeLogs((current) => !current);
            }}
            style={[styles.logButton, includeLogs && styles.logButtonActive]}
          >
            <Text style={[styles.logButtonText, includeLogs && styles.logButtonTextActive]}>
              {getTranslation(locale, includeLogs ? 'feedback.logsAttached' : 'feedback.attachLogs', { count: logLineCount })}
            </Text>
          </TouchableOpacity>
          <Text style={styles.logNotice}>{t('feedback.logsNotice')}</Text>
          {PERF_DEBUG_ENABLED && Platform.OS === 'android' ? <TouchableOpacity
            style={styles.secondaryButton}
            onPress={() => void exportLogs()}
            disabled={exportingLogs}
          >
            <Text style={styles.secondaryButtonText}>{t(exportingLogs ? 'feedback.exportingLogs' : logExported ? 'feedback.logsExported' : 'feedback.exportLogs')}</Text>
          </TouchableOpacity> : null}
          {!!error && <Text style={styles.error}>{error}</Text>}
          <View style={styles.actions}>
            <TouchableOpacity style={styles.secondaryButton} onPress={onClose} activeOpacity={0.9}>
              <Text style={styles.secondaryButtonText}>{t('feedback.close')}</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.primaryButton} onPress={() => void submit()} activeOpacity={0.9} disabled={submitting || picking || !title.trim() || !content.trim()}>
              <Text style={styles.primaryButtonText}>{submitting ? t('feedback.submitting') : t('feedback.submit')}</Text>
            </TouchableOpacity>
          </View>
          </ScrollView>
        </View>
      </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const createStyles = (colors: ThemePalette) => StyleSheet.create({
  keyboard: { flex: 1 },
  attachment: { gap: spacing.xs },
  attachmentRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  attachmentName: { flex: 1 },
  backdrop: { flex: 1, backgroundColor: 'rgba(15, 23, 42, 0.5)', justifyContent: 'flex-end', padding: spacing.lg },
  card: { maxHeight: '94%', backgroundColor: colors.surface, borderRadius: borderRadius.xl, padding: spacing.lg, ...shadows.lg },
  scrollContent: { gap: spacing.md },
  title: { color: colors.foreground, fontSize: typography.sizes.lg, fontWeight: typography.weights.semibold },
  fieldLabel: { marginBottom: -spacing.sm, color: colors.mutedForeground, fontSize: typography.sizes.sm, fontWeight: typography.weights.medium },
  input: { borderWidth: 1, borderColor: colors.border, borderRadius: borderRadius.md, paddingHorizontal: spacing.md, paddingVertical: spacing.md, fontSize: typography.sizes.base, color: colors.foreground, backgroundColor: colors.background },
  typeSelector: { minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderWidth: 1, borderColor: colors.border, borderRadius: borderRadius.md, paddingHorizontal: spacing.md, backgroundColor: colors.background },
  typeSelectorText: { color: colors.foreground, fontSize: typography.sizes.base },
  typeSelectorChevron: { color: colors.mutedForeground, fontSize: typography.sizes.xl },
  typeOptions: { marginTop: -spacing.sm, borderWidth: 1, borderColor: colors.border, borderRadius: borderRadius.md, overflow: 'hidden', backgroundColor: colors.surface },
  typeOption: { minHeight: 46, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: spacing.md, borderBottomWidth: 1, borderBottomColor: colors.border },
  typeOptionLast: { borderBottomWidth: 0 },
  typeOptionSelected: { backgroundColor: colors.primarySoft },
  typeOptionText: { color: colors.foreground, fontSize: typography.sizes.base },
  typeOptionTextSelected: { color: colors.primaryDark, fontWeight: typography.weights.semibold },
  typeOptionCheck: { color: colors.primaryDark, fontSize: typography.sizes.base, fontWeight: typography.weights.bold },
  textarea: { minHeight: 120 },
  logButton: { borderWidth: 1, borderColor: colors.border, backgroundColor: colors.muted, borderRadius: borderRadius.md, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  logButtonActive: { borderColor: colors.primary, backgroundColor: colors.primarySoft },
  logButtonText: { color: colors.mutedForeground, fontSize: typography.sizes.sm, fontWeight: typography.weights.medium },
  logButtonTextActive: { color: colors.primaryDark },
  logNotice: { marginTop: -spacing.sm, color: colors.mutedForeground, fontSize: typography.sizes.xs },
  error: { color: colors.error, fontSize: typography.sizes.sm },
  notice: { color: colors.primaryDark, fontSize: typography.sizes.sm, lineHeight: 20, padding: spacing.md, borderRadius: borderRadius.md, backgroundColor: colors.primarySoft },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', gap: spacing.sm },
  primaryButton: { backgroundColor: colors.primary, paddingHorizontal: spacing.lg, paddingVertical: spacing.md, borderRadius: borderRadius.full },
  primaryButtonText: { color: colors.primaryForeground, fontSize: typography.sizes.sm, fontWeight: typography.weights.semibold },
  secondaryButton: { backgroundColor: colors.muted, paddingHorizontal: spacing.lg, paddingVertical: spacing.md, borderRadius: borderRadius.full },
  secondaryButtonText: { color: colors.foreground, fontSize: typography.sizes.sm, fontWeight: typography.weights.medium },
});
