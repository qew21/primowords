import { actionFailure } from '../lib/action-message';
import { KeyboardViewport, FormScrollView, FormInput } from './KeyboardViewport';
import { useThemeStyles } from './AppThemeProvider';
import { useEffect, useState } from 'react';
import { Modal, Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { File as ExpoFile } from 'expo-file-system';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { launchImageLibraryAsync, type ImagePickerAsset } from 'expo-image-picker';
import { submitFeedback } from '../lib/api';
import { getTranslation } from '../lib/i18n';
import { borderRadius, shadows, spacing, typography, type ThemePalette } from '../theme';
import type { AppLocale } from '../../shared/preferences';
import {
  FEEDBACK_IMAGE_ACCEPT,
  FEEDBACK_MAX_IMAGE_ATTACHMENTS,
  FEEDBACK_VIDEO_ACCEPT,
  isSupportedFeedbackAttachmentSignature,
  validateFeedbackAttachmentSelection,
  type FeedbackMediaKind,
} from '../../shared/feedback-attachment';
import { useUpdateManager } from './UpdateProvider';
import { getRecentAppLogs, PERF_DEBUG_ENABLED } from '../lib/app-logger';
import { exportPersistentAppLogs } from '../lib/app-log-file';

const FEEDBACK_TYPES = [
  { value: 'bug', label: 'feedback.typeBug' },
  { value: 'feature', label: 'feedback.typeFeature' },
  { value: 'suggestion', label: 'feedback.typeSuggestion' },
  { value: 'other', label: 'feedback.typeOther' },
] as const;

type FeedbackAttachment = {
  kind: FeedbackMediaKind;
  name: string;
  mimeType: string | null | undefined;
  size: number;
  body: Blob | { uri: string; name: string; type: string };
};

function feedbackAttachmentSizeLabel(bytes: number) {
  const megabytes = bytes / (1024 * 1024);
  return megabytes < 0.1 ? '<0.1 MB' : `${megabytes.toFixed(1)} MB`;
}

function pickFeedbackFilesOnWeb(kind: FeedbackMediaKind): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    let finished = false;
    const finish = (files: File[]) => {
      if (finished) return;
      finished = true;
      window.removeEventListener('focus', onWindowFocus);
      input.remove();
      resolve(files);
    };
    const onWindowFocus = () => {
      window.setTimeout(() => {
        if (!input.files?.length) finish([]);
      }, 300);
    };

    input.type = 'file';
    input.accept = kind === 'image' ? FEEDBACK_IMAGE_ACCEPT : FEEDBACK_VIDEO_ACCEPT;
    input.multiple = kind === 'image';
    input.style.position = 'fixed';
    input.style.left = '-10000px';
    input.addEventListener('change', () => finish(Array.from(input.files ?? [])), { once: true });
    input.addEventListener('cancel', () => finish([]), { once: true });
    window.addEventListener('focus', onWindowFocus, { once: true });
    document.body.append(input);
    // Keep the native file chooser directly inside the button's user gesture.
    input.click();
  });
}

async function readFeedbackAttachmentHeader(attachment: FeedbackAttachment) {
  if ('uri' in attachment.body) {
    const file = new ExpoFile(attachment.body.uri);
    return new Uint8Array(await file.slice(0, 128).arrayBuffer());
  }
  return new Uint8Array(await attachment.body.slice(0, 128).arrayBuffer());
}

export function FeedbackModal({
  visible,
  reportTitle,
  locale,
  onClose,
}: {
  visible: boolean;
  reportTitle?: string;
  locale: AppLocale;
  onClose: () => void;
}) {
  const styles = useThemeStyles(createStyles);

  const [type, setType] = useState<(typeof FEEDBACK_TYPES)[number]['value']>(reportTitle ? 'other' : 'suggestion');
  const [typeMenuOpen, setTypeMenuOpen] = useState(false);
  const [title, setTitle] = useState(() => reportTitle ?? getTranslation(locale, 'feedback.defaultTitle'));
  const [content, setContent] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [picking, setPicking] = useState(false);
  const [attachments, setAttachments] = useState<FeedbackAttachment[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [includeLogs, setIncludeLogs] = useState(false);
  const [logLineCount, setLogLineCount] = useState(0);
  const [exportingLogs, setExportingLogs] = useState(false);
  const [logExported, setLogExported] = useState(false);
  const { versionInfo } = useUpdateManager();
  const insets = useSafeAreaInsets();
  const t = (key: string) => getTranslation(locale, key);
  const defaultTitle = reportTitle ?? t('feedback.defaultTitle');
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
    setTitle(defaultTitle);
    setLogLineCount(collectLogs().length);
  }, [visible, defaultTitle]);

  const exportLogs = async () => {
    setExportingLogs(true);
    setError(null);
    setLogExported(false);
    try {
      const uri = await exportPersistentAppLogs();
      if (uri) setLogExported(true);
    } catch (caught) {
      setError(actionFailure(caught, locale === 'zh' ? '日志导出失败，请重试。' : 'Could not export logs. Try again.'));
    } finally {
      setExportingLogs(false);
    }
  };

  const pickAttachments = async (kind: FeedbackMediaKind) => {
    const currentKind = attachments[0]?.kind;
    if (currentKind && currentKind !== kind) {
      setError(t('feedback.attachmentModeConflict'));
      return;
    }
    setPicking(true);
    setError(null);
    try {
      let nextAttachments: FeedbackAttachment[];
      if (Platform.OS === 'web') {
        const files = await pickFeedbackFilesOnWeb(kind);
        if (!files.length) return;
        nextAttachments = files.map((file) => ({
          kind,
          name: file.name,
          mimeType: file.type,
          size: file.size,
          body: file,
        }));
      } else {
        const result = await launchImageLibraryAsync({
          mediaTypes: [kind === 'image' ? 'images' : 'videos'],
          allowsMultipleSelection: kind === 'image',
          ...(kind === 'image' ? { selectionLimit: FEEDBACK_MAX_IMAGE_ATTACHMENTS } : {}),
          quality: 1,
        });
        if (result.canceled) return;
        if (!result.assets.length || result.assets.some(asset => asset.type !== kind)) {
          throw new Error(t('feedback.attachmentUnavailable'));
        }
        nextAttachments = result.assets.map((asset: ImagePickerAsset): FeedbackAttachment => {
          const name = asset.fileName || asset.file?.name || (kind === 'video' ? 'video' : 'image');
          const size = asset.file?.size ?? asset.fileSize;
          if (typeof size !== 'number' || !Number.isSafeInteger(size) || size <= 0) {
            throw new Error(t('feedback.attachmentUnavailable'));
          }
          return {
            kind,
            name,
            size,
            mimeType: asset.mimeType,
            body: asset.file ?? { uri: asset.uri, name, type: asset.mimeType || 'application/octet-stream' },
          };
        });
      }
      for (const attachment of nextAttachments) {
        let header: Uint8Array;
        try {
          header = await readFeedbackAttachmentHeader(attachment);
        } catch {
          throw new Error(t('feedback.attachmentUnavailable'));
        }
        if (!isSupportedFeedbackAttachmentSignature(kind, header)) {
          throw new Error(t('feedback.attachmentUnsupported'));
        }
      }
      const selectionError = validateFeedbackAttachmentSelection(nextAttachments);
      if (selectionError === 'too-many') throw new Error(t('feedback.attachmentTooMany'));
      if (selectionError === 'images-too-large') throw new Error(t('feedback.attachmentImagesTooLarge'));
      if (selectionError === 'video-too-large') throw new Error(t('feedback.attachmentVideoTooLarge'));
      if (selectionError) throw new Error(t('feedback.attachmentModeConflict'));
      setAttachments(nextAttachments);
    } catch (caught) {
      const validation = ['Unavailable', 'Unsupported', 'TooMany', 'ImagesTooLarge', 'VideoTooLarge', 'ModeConflict']
        .map(key => t('feedback.attachment' + key));
      setError(caught instanceof Error && validation.includes(caught.message)
        ? caught.message : actionFailure(caught, t('feedback.attachmentUnavailable')));
    } finally {
      setPicking(false);
    }
  };

  const submit = async () => {
    if (picking || submitting || !content.trim()) return;
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const diagnosticLogs = includeLogs ? collectLogs().join('\n') : undefined;
      const result = await submitFeedback({
        type: type.trim(),
        title: title.trim() || defaultTitle,
        content: content.trim(),
        appVersion: versionInfo.appVersion,
        buildNumber: versionInfo.buildNumber,
        platform: versionInfo.platform,
        channel: versionInfo.channel,
        diagnosticLogs,
      }, attachments.map(attachment => attachment.body));
      if (result?.localMode === true) {
        setNotice('离线时无法发送反馈。');
        return;
      }
      setTitle(defaultTitle);
      setContent('');
      setAttachments([]);
      if (attachments.length && result?.notificationSent === false) {
        setNotice(t('feedback.attachmentSaved'));
        return;
      }
      onClose();
    } catch (caught) {
      setError(actionFailure(caught, locale === 'zh' ? '反馈未提交，请稍后重试。' : 'Could not send feedback. Try again later.'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <KeyboardViewport style={styles.keyboard}>
        <View style={styles.backdrop}>
          <View style={[styles.card, { paddingBottom: Math.max(spacing.md, insets.bottom) }]}>
            <Text style={styles.title}>{t('feedback.title')}</Text>
            <FormScrollView
              style={styles.formScroll}
              contentContainerStyle={styles.scrollContent}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
            >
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
              <Text style={styles.fieldLabel}>{t('feedback.titleLabel')}</Text>
              <FormInput
                value={title}
                onChangeText={setTitle}
                style={styles.input}
                placeholder={t('feedback.titlePlaceholder')}
                accessibilityLabel={t('feedback.titleLabel')}
                editable={!submitting}
                maxLength={200}
              />
              <Text style={styles.fieldLabel}>{t('feedback.contentLabel')}</Text>
              <FormInput
                value={content}
                onChangeText={setContent}
                style={[styles.input, styles.textarea]}
                multiline
                textAlignVertical="top"
                placeholder={t('feedback.contentPlaceholder')}
                editable={!submitting}
              />
              <View style={styles.attachment}>
                <View style={styles.attachmentActions}>
                  <TouchableOpacity
                    accessibilityRole="button"
                    style={[styles.secondaryButton, styles.attachmentAction]}
                    disabled={picking || submitting}
                    onPress={() => void pickAttachments('image')}
                  >
                    <Text style={styles.secondaryButtonText}>{t(picking ? 'feedback.pickingImages' : 'feedback.attachImages')}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    accessibilityRole="button"
                    style={[styles.secondaryButton, styles.attachmentAction]}
                    disabled={picking || submitting}
                    onPress={() => void pickAttachments('video')}
                  >
                    <Text style={styles.secondaryButtonText}>{t(picking ? 'feedback.pickingVideo' : 'feedback.attachVideo')}</Text>
                  </TouchableOpacity>
                </View>
                {attachments.length ? <>
                  <Text style={styles.logNotice}>
                    {attachments[0].kind === 'image'
                      ? getTranslation(locale, 'feedback.selectedImageSummary', {
                        count: attachments.length,
                        size: feedbackAttachmentSizeLabel(attachments.reduce((total, attachment) => total + attachment.size, 0)),
                      })
                      : getTranslation(locale, 'feedback.selectedVideoSummary', {
                        size: feedbackAttachmentSizeLabel(attachments[0].size),
                      })}
                  </Text>
                  {attachments.map((attachment, index) => <View key={`${attachment.name}-${index}`} style={styles.attachmentRow}>
                    <Text style={[styles.logNotice, styles.attachmentName]} numberOfLines={1}>
                      {attachment.name} · {feedbackAttachmentSizeLabel(attachment.size)}
                    </Text>
                    <TouchableOpacity
                      accessibilityRole="button"
                      accessibilityLabel={t('feedback.removeAttachment')}
                      onPress={() => setAttachments(current => current.filter((_, itemIndex) => itemIndex !== index))}
                      disabled={picking || submitting}
                    >
                      <Text style={styles.secondaryButtonText}>{t('feedback.removeAttachment')}</Text>
                    </TouchableOpacity>
                  </View>)}
                </> : <Text style={styles.attachmentLimit}>{t('feedback.attachmentLimit')}</Text>}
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
                <View style={[styles.logCheckbox, includeLogs && styles.logCheckboxActive]}>
                  {includeLogs ? <Text style={styles.logCheckboxMark}>✓</Text> : null}
                </View>
                <Text style={[styles.logButtonText, includeLogs && styles.logButtonTextActive]} numberOfLines={1}>
                  {getTranslation(locale, includeLogs ? 'feedback.logsAttached' : 'feedback.attachLogs', { count: logLineCount })}
                </Text>
              </TouchableOpacity>
              {PERF_DEBUG_ENABLED && Platform.OS === 'android' ? <TouchableOpacity
                style={styles.secondaryButton}
                onPress={() => void exportLogs()}
                disabled={exportingLogs}
              >
                <Text style={styles.secondaryButtonText}>{t(exportingLogs ? 'feedback.exportingLogs' : logExported ? 'feedback.logsExported' : 'feedback.exportLogs')}</Text>
              </TouchableOpacity> : null}
            </FormScrollView>
            {notice ? <Text accessibilityLiveRegion="polite" style={styles.notice}>{notice}</Text> : null}
            {!!error && <Text accessibilityLiveRegion="assertive" style={styles.error}>{error}</Text>}
            <View style={styles.actions}>
              <TouchableOpacity style={styles.secondaryButton} onPress={onClose} activeOpacity={0.9}>
                <Text style={styles.secondaryButtonText}>{t('feedback.close')}</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.primaryButton} onPress={() => void submit()} activeOpacity={0.9} disabled={submitting || picking || !content.trim()}>
                <Text style={styles.primaryButtonText}>{submitting ? t('feedback.submitting') : t('feedback.submit')}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </KeyboardViewport>
    </Modal>
  );
}

const createStyles = (colors: ThemePalette) => StyleSheet.create({
  keyboard: { flex: 1 },
  attachment: { gap: spacing.sm },
  attachmentActions: { flexDirection: 'row', gap: spacing.sm },
  attachmentAction: { flex: 1, alignItems: 'center', paddingHorizontal: spacing.sm },
  attachmentRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  attachmentName: { flex: 1 },
  backdrop: { flex: 1, backgroundColor: 'rgba(15, 23, 42, 0.5)', justifyContent: 'center', alignItems: 'center', padding: spacing.md },
  card: { width: '100%', maxWidth: 560, maxHeight: '96%', minHeight: 0, flexShrink: 1, backgroundColor: colors.surface, borderRadius: borderRadius.xl, padding: spacing.lg, ...shadows.lg },
  formScroll: { flexShrink: 1, minHeight: 0 },
  scrollContent: { gap: spacing.md, paddingBottom: spacing.sm },
  title: { marginBottom: spacing.md, color: colors.foreground, fontSize: typography.sizes.lg, fontWeight: typography.weights.semibold },
  fieldLabel: { marginBottom: -spacing.xs, color: colors.mutedForeground, fontSize: typography.sizes.sm, fontWeight: typography.weights.medium },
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
  textarea: { minHeight: 104 },
  attachmentLimit: { color: colors.mutedForeground, fontSize: typography.sizes.xs, lineHeight: 18 },
  logButton: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.muted, borderRadius: borderRadius.md, paddingHorizontal: spacing.md, paddingVertical: spacing.md },
  logButtonActive: { borderColor: colors.primary, backgroundColor: colors.primarySoft },
  logCheckbox: { width: 18, height: 18, borderRadius: borderRadius.sm, borderWidth: 1, borderColor: colors.mutedForeground, alignItems: 'center', justifyContent: 'center' },
  logCheckboxActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  logCheckboxMark: { color: colors.primaryForeground, fontSize: 12, lineHeight: 16, fontWeight: typography.weights.bold },
  logButtonText: { flex: 1, color: colors.mutedForeground, fontSize: typography.sizes.sm, fontWeight: typography.weights.medium },
  logButtonTextActive: { color: colors.primaryDark },
  logNotice: { color: colors.mutedForeground, fontSize: typography.sizes.xs },
  error: { marginTop: spacing.sm, color: colors.error, fontSize: typography.sizes.sm },
  notice: { marginTop: spacing.sm, color: colors.primaryDark, fontSize: typography.sizes.sm, lineHeight: 20, padding: spacing.md, borderRadius: borderRadius.md, backgroundColor: colors.primarySoft },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', gap: spacing.sm, marginTop: spacing.md, paddingTop: spacing.md, borderTopWidth: 1, borderTopColor: colors.border },
  primaryButton: { backgroundColor: colors.primary, paddingHorizontal: spacing.lg, paddingVertical: spacing.md, borderRadius: borderRadius.full },
  primaryButtonText: { color: colors.primaryForeground, fontSize: typography.sizes.sm, fontWeight: typography.weights.semibold },
  secondaryButton: { backgroundColor: colors.muted, paddingHorizontal: spacing.lg, paddingVertical: spacing.md, borderRadius: borderRadius.full },
  secondaryButtonText: { color: colors.foreground, fontSize: typography.sizes.sm, fontWeight: typography.weights.medium },
});
