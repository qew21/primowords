import { actionFailure } from '../lib/action-message';
import { KeyboardViewport, FormScrollView, FormInput } from './KeyboardViewport';
import { useThemeStyles } from './AppThemeProvider';
import { SessionRenewal } from './SessionRenewal';
import { useEffect, useRef, useState } from 'react';
import { Keyboard, Modal, Platform, StyleSheet, Text, TouchableOpacity, View, type ScrollView } from 'react-native';
import { File as ExpoFile } from 'expo-file-system';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { launchImageLibraryAsync, type ImagePickerAsset } from 'expo-image-picker';
import { getNativeSessionExpired, submitFeedback } from '../lib/api';
import { feedbackFailureMessage } from '../lib/feedback-message';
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
import { getRecentAppLogs, PERF_DEBUG_ENABLED, recordAppLog } from '../lib/app-logger';
import { exportPersistentAppLogs } from '../lib/app-log-file';

const MAX_CONTENT_LENGTH = 5_000;
const FEEDBACK_TYPES = [
  { value: 'bug', label: 'feedback.typeBug' },
  { value: 'feature', label: 'feedback.typeFeature' },
  { value: 'suggestion', label: 'feedback.typeSuggestion' },
  { value: 'other', label: 'feedback.typeOther' },
] as const;

type FeedbackAttachment = {
  kind: FeedbackMediaKind;
  name: string;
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

// The Web build of expo-file-system lacks the native file handle API.
// Browser-selected File objects always take the Blob path below.
function nativeAttachmentFile(uri: string) {
  const file = new ExpoFile(uri);
  if (!('open' in file) || typeof file.open !== 'function' || !('size' in file)
    || typeof file.size !== 'number' || !Number.isSafeInteger(file.size) || file.size <= 0) {
    throw new Error('Cannot read selected media');
  }
  return { size: file.size, open: file.open.bind(file) };
}

async function readFeedbackAttachmentHeader(attachment: FeedbackAttachment) {
  if ('uri' in attachment.body) {
    // Expo File.slice reads the entire file and builds a Blob from typed
    // bytes, which the native React Native Blob constructor rejects.
    const handle = nativeAttachmentFile(attachment.body.uri).open();
    try {
      return handle.readBytes(Math.min(128, attachment.size));
    } finally {
      handle.close();
    }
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
  const [title, setTitle] = useState<string | null>(null);
  const [content, setContent] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [picking, setPicking] = useState<FeedbackMediaKind | null>(null);
  const [needsRenewal, setNeedsRenewal] = useState(false);
  const form = useRef<ScrollView>(null);
  const session = useRef(0);
  const sending = useRef(false);
  const selecting = useRef(false);
  const [attachments, setAttachments] = useState<FeedbackAttachment[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [includeLogs, setIncludeLogs] = useState(false);
  const [logLineCount, setLogLineCount] = useState(0);
  const [exportingLogs, setExportingLogs] = useState(false);
  const [logExported, setLogExported] = useState(false);
  const [renewing, setRenewing] = useState(false);
  const showLogin = visible && needsRenewal && renewing;
  const { versionInfo } = useUpdateManager();
  const insets = useSafeAreaInsets();
  const t = (key: string) => getTranslation(locale, key);
  const defaultTitle = reportTitle ?? t('feedback.defaultTitle');
  const selectedFeedbackType = FEEDBACK_TYPES.find((item) => item.value === type) ?? FEEDBACK_TYPES[2];
  const hasPicker = (Platform.OS as string) !== 'harmony';
  const length = content.trim().length;
  const canSubmit = !submitting && !picking && !needsRenewal && length > 0 && length <= MAX_CONTENT_LENGTH;

  // Email attachments keep the same short window in every build. Debug builds
  // can export the larger persisted log separately without overflowing email.
  const collectLogs = () => getRecentAppLogs();

  useEffect(() => {
    if (!visible) return;
    selecting.current = false;
    setPicking(null);
    setTypeMenuOpen(false);
    setIncludeLogs(false);
    setExportingLogs(false);
    setLogExported(false);
    setNotice(null);
    setError(null);
    setNeedsRenewal(getNativeSessionExpired());
    setRenewing(false);
    setLogLineCount(collectLogs().length);
    return () => { session.current += 1; };
  }, [visible]);

  useEffect(() => {
    if (showLogin) form.current?.scrollTo({ y: 0, animated: false });
  }, [showLogin]);

  const close = () => {
    session.current += 1;
    Keyboard.dismiss();
    onClose();
  };

  const exportLogs = async () => {
    const opened = session.current;
    setExportingLogs(true);
    setError(null);
    setLogExported(false);
    try {
      const uri = await exportPersistentAppLogs();
      if (uri && session.current === opened) setLogExported(true);
    } catch (caught) {
      const message = actionFailure(caught, locale === 'zh' ? '日志导出失败，请重试。' : 'Could not export logs. Try again.');
      if (session.current === opened) setError(message);
    } finally {
      if (session.current === opened) setExportingLogs(false);
    }
  };

  const pickAttachments = async (kind: FeedbackMediaKind) => {
    if (selecting.current || sending.current) return;
    const opened = session.current;
    const currentKind = attachments[0]?.kind;
    if (currentKind && currentKind !== kind) {
      setError(t('feedback.attachmentModeConflict'));
      return;
    }
    selecting.current = true;
    setPicking(kind);
    setError(null);
    try {
      let nextAttachments: FeedbackAttachment[];
      if (Platform.OS === 'web') {
        const files = await pickFeedbackFilesOnWeb(kind);
        if (!files.length || session.current !== opened) return;
        nextAttachments = files.map((file) => ({
          kind,
          name: file.name,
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
        if (result.canceled || session.current !== opened) return;
        if (!result.assets.length || result.assets.some(asset => !asset.uri || (asset.type && asset.type !== kind))) {
          return setError(t('feedback.attachmentUnavailable'));
        }
        nextAttachments = result.assets.map((asset: ImagePickerAsset): FeedbackAttachment => {
          const name = asset.fileName || kind;
          return {
            kind,
            name,
            size: nativeAttachmentFile(asset.uri).size,
            body: { uri: asset.uri, name, type: asset.mimeType || 'application/octet-stream' },
          };
        });
      }
      const selectionError = validateFeedbackAttachmentSelection(nextAttachments);
      if (selectionError === 'too-many') return setError(t('feedback.attachmentTooMany'));
      if (selectionError === 'images-too-large') return setError(t('feedback.attachmentImagesTooLarge'));
      if (selectionError === 'video-too-large') return setError(t('feedback.attachmentVideoTooLarge'));
      if (selectionError === 'invalid-size') return setError(t('feedback.attachmentUnavailable'));
      if (selectionError) return setError(t('feedback.attachmentModeConflict'));
      for (const attachment of nextAttachments) {
        const header = await readFeedbackAttachmentHeader(attachment);
        if (session.current !== opened) return;
        if (!isSupportedFeedbackAttachmentSignature(kind, header)) {
          return setError(t('feedback.attachmentUnsupported'));
        }
      }
      setAttachments(nextAttachments);
    } catch (caught) {
      const message = actionFailure(caught, t('feedback.attachmentUnavailable'));
      if (session.current === opened) setError(message);
    } finally {
      if (session.current === opened) {
        selecting.current = false;
        setPicking(null);
      }
    }
  };

  const submit = async () => {
    if (!canSubmit || selecting.current || sending.current) return;
    Keyboard.dismiss();
    setError(null);
    setNotice(null);
    setTypeMenuOpen(false);
    if (getNativeSessionExpired()) {
      setNeedsRenewal(true);
      return;
    }
    const opened = session.current;
    // A submitted draft stays locked until the response, even when the user
    // closes the modal. A late response must never close a reopened modal.
    sending.current = true;
    setSubmitting(true);
    try {
      const diagnosticLogs = includeLogs ? collectLogs().join('\n') : undefined;
      const result = await submitFeedback({
        type: type.trim(),
        title: title?.trim() || defaultTitle,
        content: content.trim(),
        appVersion: versionInfo.appVersion,
        buildNumber: versionInfo.buildNumber,
        platform: versionInfo.platform,
        channel: versionInfo.channel,
        diagnosticLogs,
      }, attachments.map(attachment => attachment.body));
      if (result?.localMode === true) {
        if (session.current === opened) setNotice(locale === 'zh' ? '联网后再提交反馈。' : 'Connect to the internet to send feedback.');
        return;
      }
      if (result?.notificationSent === false) recordAppLog('warn', ['[feedback] saved without notification']);
      setType(reportTitle ? 'other' : 'suggestion');
      setTitle(null);
      setContent('');
      setAttachments([]);
      setIncludeLogs(false);
      if (session.current === opened) close();
      else setNotice(locale === 'zh' ? '反馈已提交。' : 'Feedback sent.');
    } catch (caught) {
      if (getNativeSessionExpired()) {
        recordAppLog('warn', ['[feedback] sign-in required']);
        setNeedsRenewal(true);
      } else {
        const message = feedbackFailureMessage(caught, locale);
        if (session.current === opened) setError(message);
      }
    } finally {
      sending.current = false;
      setSubmitting(false);
    }
  };

  const backToDraft = () => { Keyboard.dismiss(); setRenewing(false); };
  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={showLogin ? backToDraft : close}>
      <KeyboardViewport style={styles.keyboard}>
        <View style={styles.backdrop}>
          <View style={[styles.card, { paddingBottom: Math.max(spacing.md, insets.bottom) }]}>
            <Text style={styles.title}>{showLogin ? (locale === 'zh' ? '重新登录' : 'Sign in again') : t('feedback.title')}</Text>
            <FormScrollView
              ref={form}
              style={styles.formScroll}
              contentContainerStyle={styles.scrollContent}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
            >
              {showLogin ? <SessionRenewal locale={locale} expanded onRenewed={() => {
                backToDraft();
                setNeedsRenewal(false);
                setError(null);
                setNotice(locale === 'zh' ? '已登录，请确认内容后提交。' : 'Signed in. Review your feedback and submit when ready.');
              }} /> : <>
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
                value={title ?? defaultTitle}
                onChangeText={setTitle}
                style={styles.input}
                placeholder={t('feedback.titlePlaceholder')}
                accessibilityLabel={t('feedback.titleLabel')}
                editable={!submitting}
                maxLength={200}
              />
              <View style={styles.contentLabel}>
                <Text style={styles.fieldLabel}>{t('feedback.contentLabel')}</Text>
                {length >= MAX_CONTENT_LENGTH * 0.9 &&
                  <Text style={styles.logNotice}>{length} / {MAX_CONTENT_LENGTH}</Text>}
              </View>
              <FormInput
                value={content}
                onChangeText={setContent}
                style={[styles.input, styles.textarea]}
                multiline
                accessibilityLabel={t('feedback.contentLabel')}
                textAlignVertical="top"
                placeholder={t('feedback.contentPlaceholder')}
                editable={!submitting}
              />
              {hasPicker && <View style={styles.attachment}>
                <View style={styles.attachmentActions}>
                  <TouchableOpacity
                    accessibilityRole="button"
                    style={[styles.secondaryButton, styles.attachmentAction]}
                    disabled={!!picking || submitting}
                    onPress={() => void pickAttachments('image')}
                  >
                    <Text style={styles.secondaryButtonText}>{t(picking === 'image' ? 'feedback.pickingImages' : 'feedback.attachImages')}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    accessibilityRole="button"
                    style={[styles.secondaryButton, styles.attachmentAction]}
                    disabled={!!picking || submitting}
                    onPress={() => void pickAttachments('video')}
                  >
                    <Text style={styles.secondaryButtonText}>{t(picking === 'video' ? 'feedback.pickingVideo' : 'feedback.attachVideo')}</Text>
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
                      disabled={!!picking || submitting}
                    >
                      <Text style={styles.secondaryButtonText}>{t('feedback.removeAttachment')}</Text>
                    </TouchableOpacity>
                  </View>)}
                </> : <Text style={styles.attachmentLimit}>{t('feedback.attachmentLimit')}</Text>}
              </View>}
              <TouchableOpacity
                accessibilityRole="checkbox"
                disabled={submitting}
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
                disabled={exportingLogs || submitting}
              >
                <Text style={styles.secondaryButtonText}>{t(exportingLogs ? 'feedback.exportingLogs' : logExported ? 'feedback.logsExported' : 'feedback.exportLogs')}</Text>
              </TouchableOpacity> : null}
              </>}
            </FormScrollView>
            {showLogin ? null : length > MAX_CONTENT_LENGTH ? <Text accessibilityLiveRegion="polite" style={styles.error}>
              {locale === 'zh' ? '请将反馈内容缩短到 5000 字以内。' : 'Shorten the feedback to 5,000 characters or fewer.'}
            </Text> : error ? <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text>
              : notice ? <Text accessibilityLiveRegion="polite" style={styles.notice}>{notice}</Text> : null}
            <View style={styles.actions}>
              <TouchableOpacity accessibilityRole="button" style={styles.secondaryButton} onPress={showLogin ? backToDraft : close} activeOpacity={0.9}>
                <Text style={styles.secondaryButtonText}>{showLogin ? (locale === 'zh' ? '返回反馈' : 'Back to draft') : t('feedback.close')}</Text>
              </TouchableOpacity>
              {showLogin ? null : needsRenewal ? <TouchableOpacity accessibilityRole="button" style={styles.primaryButton}
                onPress={() => { Keyboard.dismiss(); setRenewing(true); }} activeOpacity={0.9}>
                <Text style={styles.primaryButtonText}>{locale === 'zh' ? '重新登录' : 'Sign in again'}</Text>
              </TouchableOpacity> : <TouchableOpacity accessibilityRole="button" style={[styles.primaryButton, !canSubmit && styles.disabled]} onPress={() => void submit()} activeOpacity={0.9} disabled={!canSubmit}>
                <Text style={styles.primaryButtonText}>{submitting ? t('feedback.submitting') : t('feedback.submit')}</Text>
              </TouchableOpacity>}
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
  contentLabel: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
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
  notice: { marginTop: spacing.sm, color: colors.primaryDark, fontSize: typography.sizes.sm, lineHeight: 20 },
  disabled: { opacity: 0.55 },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', gap: spacing.sm, marginTop: spacing.md, paddingTop: spacing.md, borderTopWidth: 1, borderTopColor: colors.border },
  primaryButton: { minHeight: 44, justifyContent: 'center', backgroundColor: colors.primary, paddingHorizontal: spacing.lg, paddingVertical: spacing.md, borderRadius: borderRadius.full },
  primaryButtonText: { color: colors.primaryForeground, fontSize: typography.sizes.sm, fontWeight: typography.weights.semibold },
  secondaryButton: { minHeight: 44, justifyContent: 'center', backgroundColor: colors.muted, paddingHorizontal: spacing.lg, paddingVertical: spacing.md, borderRadius: borderRadius.full },
  secondaryButtonText: { color: colors.foreground, fontSize: typography.sizes.sm, fontWeight: typography.weights.medium },
});
