import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Image, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import qrcode from 'qrcode-generator';
import Ionicons from '@expo/vector-icons/Ionicons';
import siteConfig from '../../shared/public-site-config.json';
import type { SavedSentenceSource } from '../../shared/saved-sentences';
import { exportSentencePoster } from '../lib/export-sentence-poster';
import { sharedSentenceUrl } from '../lib/shared-sentence';
import { DEFAULT_SENTENCE_PRESENTATION, presentSentence } from '../lib/sentence-presentation';
import { resolveSavedSentenceContent, type SavedSentenceContent } from '../lib/saved-sentence-content';
import { resolveSharedSentenceAudioUrl } from '../lib/shared-sentence-audio';
import type { SentenceContext } from './SentenceWordPanel';

const QR_MODULE_SIZE = 1.25;
const QR_QUIET_ZONE = 4;
const USE_QR_IMAGE = (Platform.OS as string) === 'harmony';
type PosterCodeStatus = 'loading' | 'ready' | 'error';

function PosterCode({ url, onStatus }: { url: string; onStatus: (status: PosterCodeStatus) => void }) {
  const { edge, uri, runs } = useMemo(() => {
    const code = qrcode(0, 'M');
    code.addData(url);
    code.make();
    const size = code.getModuleCount();
    const edge = (size + QR_QUIET_ZONE * 2) * QR_MODULE_SIZE;
    const runs: { row: number; start: number; length: number }[] = [];
    // Harmony lays out individual rectangles at fractional pixel boundaries.
    // A single bitmap preserves the QR grid through preview and PNG capture.
    if (USE_QR_IMAGE) {
      const cellSize = 4;
      return { edge, uri: code.createDataURL(cellSize, QR_QUIET_ZONE * cellSize), runs };
    }
    for (let row = 0; row < size; row += 1) {
      let start = -1;
      for (let column = 0; column <= size; column += 1) {
        const dark = column < size && code.isDark(row, column);
        if (dark && start < 0) start = column;
        if (!dark && start >= 0) {
          runs.push({ row, start, length: column - start });
          start = -1;
        }
      }
    }
    return { edge, uri: null, runs };
  }, [url]);
  if (uri) return <Image alt="查看原句的二维码" accessibilityLabel="查看原句的二维码" source={{ uri }}
    onLoad={() => onStatus('ready')} onError={() => onStatus('error')}
    style={{ width: edge, height: edge, backgroundColor: '#fff' }} />;
  return <View accessibilityLabel="查看原句的二维码" style={{ width: edge, height: edge, backgroundColor: '#fff' }}>
    {runs.map(({ row, start, length }) => <View key={`${row}:${start}`} style={{
      position: 'absolute',
      top: (row + QR_QUIET_ZONE) * QR_MODULE_SIZE,
      left: (start + QR_QUIET_ZONE) * QR_MODULE_SIZE,
      height: QR_MODULE_SIZE,
      width: length * QR_MODULE_SIZE,
      backgroundColor: '#000',
    }} />)}
  </View>;
}

export function SentencePosterPreview({ sentence, source, onBack }: {
  sentence: SentenceContext;
  source: SavedSentenceSource | null;
  onBack: () => void;
}) {
  const poster = useRef<View>(null);
  const exportPending = useRef(false);
  const [details, setDetails] = useState<(SavedSentenceContent & { hasAudio: boolean }) | null>(null);
  const [loading, setLoading] = useState(Boolean(source));
  const [busy, setBusy] = useState(false);
  const [qrStatus, setQrStatus] = useState<PosterCodeStatus>('loading');
  const [sourceError, setSourceError] = useState('');
  const [exportError, setExportError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const presentation = sentence.presentation ?? DEFAULT_SENTENCE_PRESENTATION;

  useEffect(() => {
    if (!source) return;
    let current = true;
    setLoading(true);
    setSourceError('');
    void resolveSavedSentenceContent(source, 'zh', presentation).then(async (result) => {
      if (!result || !presentSentence(result, presentation).primary) throw new Error('找不到这句所选语言的原文。');
      if (!current) return;
      const audioUrl = await resolveSharedSentenceAudioUrl(source, result, presentation);
      if (current) setDetails({ ...result, hasAudio: Boolean(audioUrl) });
    }).catch((error: unknown) => {
      if (current) setSourceError(error instanceof Error ? error.message : '无法读取出处，请重试。');
    }).finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [attempt, presentation, source]);

  const send = async () => {
    if (!poster.current || exportPending.current) return;
    exportPending.current = true;
    setBusy(true);
    setExportError('');
    try {
      await exportSentencePoster(poster.current);
    } catch (error: unknown) {
      setExportError(error instanceof Error ? error.message : '图片生成失败，请重试。');
    } finally {
      exportPending.current = false;
      setBusy(false);
    }
  };

  const display = presentSentence(details ?? sentence, presentation);
  const publicSource = sentence.local?.publicSource;
  const longPrimaryText = display.primary.length > (display.language === 'en' ? 110 : 55);
  const quest = details?.quest;
  const localized = display.language === 'ja' || display.language === 'ko';
  const subtitle = localized ? quest?.title.zh.trim() : quest?.title.en.trim();
  const seriesZh = quest?.seriesTitle?.zh.trim();
  const seriesOriginal = localized ? quest?.seriesTitle?.[display.language]?.trim() : quest?.seriesTitle?.en.trim();
  const qrLoading = USE_QR_IMAGE && Boolean((source && details) || publicSource) && qrStatus === 'loading';
  const previewError = sourceError || (USE_QR_IMAGE && qrStatus === 'error' ? '二维码生成失败，请重试。' : '');
  return <View style={styles.preview}>
    <View style={styles.toolbar}>
      <Pressable accessibilityRole="button" onPress={onBack} style={styles.back}><Text style={styles.backText}>‹ 返回</Text></Pressable>
      <Text accessibilityRole="header" style={styles.heading}>预览分享图片</Text>
    </View>
    <ScrollView style={styles.scroll} contentContainerStyle={styles.canvas}>
      <View ref={poster} nativeID="sentence-share-poster" collapsable={false} style={styles.poster}>
        <View style={styles.rule} />
        <Text style={styles.brand}>{siteConfig.productNameZh}{'  '}{siteConfig.productNameEn}</Text>
        <Text style={[styles.original, longPrimaryText && styles.originalLong]}>{display.primary}</Text>
        {display.translation ? <Text style={styles.translation}>{display.translation}</Text> : null}
        {publicSource ? <View style={styles.footer}>
          <View style={styles.source}>
            <Text style={styles.sourceTitle}>{publicSource.title}</Text>
            <Text style={styles.caption}>{publicSource.credit}</Text>
          </View>
          <View style={styles.scan}>
            <PosterCode key={attempt} url={publicSource.url} onStatus={setQrStatus} />
            <Text style={styles.scanLabel}>扫码看原文</Text>
          </View>
        </View> : source && details ? <View style={styles.footer}>
          <View style={styles.source}>
            {quest ? <Text style={styles.version}>{quest.version.replace(/^≤\s*/, '')}</Text> : null}
            <Text style={styles.sourceTitle}>{details.title}</Text>
            {subtitle && subtitle !== details.title.trim() ? <Text style={styles.sourceTitleEn}>{subtitle}</Text> : null}
            {seriesZh || seriesOriginal ? <View style={styles.series}>
              <Text style={styles.caption}>{seriesZh || seriesOriginal}</Text>
              {seriesZh && seriesOriginal && seriesZh !== seriesOriginal ? <Text style={styles.caption}>{seriesOriginal}</Text> : null}
            </View> : null}
            {details.speaker ? <Text style={styles.caption}>{details.speaker}</Text> : null}
          </View>
          <View style={styles.scan}>
            <PosterCode key={attempt} url={sharedSentenceUrl(source, presentation)} onStatus={setQrStatus} />
            <View style={styles.scanCaption}>
              <Ionicons
                name={details.hasAudio ? 'volume-medium-outline' : 'volume-mute-outline'}
                accessibilityLabel={details.hasAudio ? '有原声' : '无原声'}
                size={12}
                color="#40584d"
              />
              <Text style={styles.scanLabel}>{details.hasAudio ? '扫码听原声' : '扫码看原句'}</Text>
            </View>
          </View>
        </View> : null}
      </View>
    </ScrollView>
    {loading || qrLoading || busy ? <ActivityIndicator accessibilityLabel={loading ? '正在读取出处' : '正在生成图片'} /> : null}
    {previewError || exportError ? <Text accessibilityRole="alert" style={styles.error}>{previewError || exportError}</Text> : null}
    {previewError ? <Pressable accessibilityRole="button" style={styles.primary} onPress={() => {
      setQrStatus('loading');
      setAttempt(value => value + 1);
    }}><Text style={styles.primaryText}>重试生成预览</Text></Pressable>
      : <Pressable accessibilityRole="button" disabled={busy || loading || qrLoading} style={[styles.primary, (busy || loading || qrLoading) && styles.disabled]} onPress={() => void send()}>
        <Text style={styles.primaryText}>{Platform.OS === 'web' ? '下载图片' : '分享图片'}</Text>
      </Pressable>}
  </View>;
}

const styles = StyleSheet.create({
  preview: { flex: 1, gap: 12, backgroundColor: '#ece9df', padding: 12, borderTopLeftRadius: 22, borderTopRightRadius: 22 },
  toolbar: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  back: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 8 },
  backText: { color: '#196659', fontWeight: '600' },
  heading: { color: '#193d36', fontSize: 17, fontWeight: '700' },
  scroll: { flex: 1 },
  canvas: { alignItems: 'center' },
  poster: { backgroundColor: '#fffdf5', width: '100%', maxWidth: 480, padding: 20, gap: 12 },
  rule: { width: 44, height: 4, backgroundColor: '#196659' },
  brand: { color: '#196659', fontSize: 10, lineHeight: 14, fontWeight: '700' },
  original: { color: '#193d36', fontSize: 24, lineHeight: 33, fontWeight: '700' },
  originalLong: { fontSize: 20, lineHeight: 28, fontWeight: '600' },
  translation: { color: '#40584d', fontSize: 13, lineHeight: 21 },
  footer: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-end', gap: 12, borderTopWidth: 1, borderTopColor: '#b6c7b9', paddingTop: 14 },
  source: { flexGrow: 1, flexBasis: 100, gap: 3 },
  version: { color: '#196659', fontSize: 10, lineHeight: 14, fontWeight: '700' },
  sourceTitle: { color: '#193d36', fontSize: 11, lineHeight: 15, fontWeight: '700' },
  sourceTitleEn: { color: '#193d36', fontSize: 10, lineHeight: 14, fontWeight: '600' },
  series: { marginTop: 3, gap: 1 },
  caption: { color: '#40584d', fontSize: 10, lineHeight: 14 },
  scan: { alignItems: 'center', flexShrink: 0, marginLeft: 'auto', gap: 3 },
  scanLabel: { color: '#40584d', fontSize: 9, lineHeight: 13 },
  scanCaption: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  primary: { alignSelf: 'center', minHeight: 44, minWidth: 160, paddingHorizontal: 15, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: '#196659' },
  primaryText: { color: '#fff', fontWeight: '700' },
  disabled: { opacity: 0.48 },
  error: { color: '#9f2d2d' },
});
