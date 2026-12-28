import { useAppPreferences } from '../lib/app-preferences';
import { actionFailure } from '../lib/action-message';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import qrcode from 'qrcode-generator';
import Ionicons from '@expo/vector-icons/Ionicons';
import siteConfig from '../../shared/public-site-config.json';
import { PosterImage } from './PosterImage';
import { posterTheme } from '../lib/poster-theme';
import type { SavedSentenceSource } from '../../shared/saved-sentences';
import { exportSentencePoster } from '../lib/export-sentence-poster';
import { sharedSentenceUrl } from '../lib/shared-sentence';
import { DEFAULT_SENTENCE_PRESENTATION, presentSentence } from '../lib/sentence-presentation';
import { resolveSavedSentenceContent, type SavedSentenceContent } from '../lib/saved-sentence-content';
import { resolveSharedSentenceAudioUrl } from '../lib/shared-sentence-audio';
import type { SentenceContext } from './SentenceWordPanel';

// Web exports at 2x. Keep each module exactly three output pixels wide.
const QR_MODULE_SIZE = Platform.OS === 'web' ? 1.5 : 1.25;
const QR_QUIET_ZONE = 4;
const USE_QR_IMAGE = Platform.OS === 'web' || (Platform.OS as string) === 'harmony';
type PosterCodeStatus = 'loading' | 'ready' | 'error';

/* eslint-disable @typescript-eslint/no-require-imports -- Metro needs literal asset paths. */
const artwork = {
  book: require('../assets/poster-book.png'),
  star: require('../assets/poster-star.png'),
  hills: require('../assets/poster-hills.png'),
};
/* eslint-enable @typescript-eslint/no-require-imports */
type Artwork = keyof typeof artwork;

function category(source: SavedSentenceSource | null, label: SentenceContext['excerptLabel']) {
  if (label) return label;
  if (!source) return '例句摘录';
  if (source.kind === 'gameText') return '设定摘录';
  if (source.kind === 'quest') return source.section === 'dialogue' ? '剧情原句' : '任务摘录';
  return '角色台词';
}

function PosterCode({ url, onStatus }: { url: string; onStatus: (status: PosterCodeStatus) => void }) {
  const { edge, uri, runs } = useMemo(() => {
    const code = qrcode(0, 'M');
    code.addData(url);
    code.make();
    const size = code.getModuleCount();
    const edge = (size + QR_QUIET_ZONE * 2) * QR_MODULE_SIZE;
    const runs: { row: number; start: number; length: number }[] = [];
    // Harmony and Web lay out individual rectangles at fractional boundaries.
    // A single bitmap preserves the QR grid through preview and PNG capture.
    if (USE_QR_IMAGE) {
      const cellSize = Platform.OS === 'web' ? 3 : 4;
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
  if (uri) return <View style={{ width: edge, height: edge, backgroundColor: '#fff' }}>
    <PosterImage source={uri} label="查看原句的二维码"
      onLoad={() => onStatus('ready')} onError={() => onStatus('error')} />
  </View>;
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
  const english = useAppPreferences().locale === 'en';
  const poster = useRef<View>(null);
  const [width, setWidth] = useState(0);
  const narrow = width < 325;
  // Align the QR edge to the pixel grid even when the sheet is narrower than the screen.
  const inset = { marginHorizontal: Math.round(width * posterTheme.margin / posterTheme.width) };
  const exportPending = useRef(false);
  const [details, setDetails] = useState<(SavedSentenceContent & { hasAudio: boolean }) | null>(null);
  const [loading, setLoading] = useState(Boolean(source));
  const [busy, setBusy] = useState(false);
  const [qrStatus, setQrStatus] = useState<PosterCodeStatus>('loading');
  const [artStatus, setArtStatus] = useState<Partial<Record<Artwork, 'ready' | 'error'>>>({});
  const [sourceError, setSourceError] = useState('');
  const [exportError, setExportError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const presentation = sentence.presentation ?? DEFAULT_SENTENCE_PRESENTATION;
  // A native snapshot must not run while an image is still decoding or fading in.
  function decoration(name: Artwork) {
    const loaded = (status: 'ready' | 'error') => setArtStatus(current =>
      current[name] === status ? current : { ...current, [name]: status });
    return <View key={name + attempt} style={[styles[name], narrow && name === 'book' && styles.smallBook]}>
      <PosterImage source={artwork[name]} onLoad={() => loaded('ready')} onError={() => loaded('error')} />
    </View>;
  }

  useEffect(() => {
    if (!source) return;
    let current = true;
    setLoading(true);
    setDetails(null);
    setSourceError('');
    setExportError('');
    void resolveSavedSentenceContent(source, 'zh', presentation).then(async (result) => {
      if (!result || !presentSentence(result, presentation).primary) throw new Error('找不到这句所选语言的原文。');
      if (!current) return;
      const audioUrl = await resolveSharedSentenceAudioUrl(source, result, presentation);
      if (current) setDetails({ ...result, hasAudio: Boolean(audioUrl) });
    }).catch((error: unknown) => {
      if (current) setSourceError(actionFailure(error, english ? 'Could not load the source. Try again.' : '无法读取出处，请重试。'));
    }).finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [attempt, english, presentation, source]);

  const send = async () => {
    if (!poster.current || exportPending.current) return;
    exportPending.current = true;
    setBusy(true);
    setExportError('');
    try {
      await exportSentencePoster(poster.current, Boolean(sentence.excerptLabel));
    } catch (error: unknown) {
      setExportError(actionFailure(error, english ? 'Could not export the image. Try again.' : '图片导出未完成，请重试。'));
    } finally {
      exportPending.current = false;
      setBusy(false);
    }
  };

  const display = presentSentence(details ?? sentence, presentation);
  const longPrimaryText = display.primary.length > (display.language === 'en' ? 110 : 55);
  const quest = details?.quest;
  const localized = display.language === 'ja' || display.language === 'ko';
  const subtitle = localized ? quest?.title.zh.trim() : quest?.title.en.trim();
  const seriesZh = quest?.seriesTitle?.zh.trim();
  const seriesOriginal = localized ? quest?.seriesTitle?.[display.language]?.trim() : quest?.seriesTitle?.en.trim();
  const qrLoading = USE_QR_IMAGE && Boolean(source && details) && qrStatus === 'loading';
  const artError = Object.values(artStatus).includes('error');
  const preparing = !width || loading || qrLoading || !artStatus.book || !artStatus.star || !artStatus.hills;
  const previewError = sourceError || (artError ? (english ? 'Could not load the artwork. Try again.' : '海报图案未能加载，请重试。')
    : USE_QR_IMAGE && qrStatus === 'error' ? (english ? 'Could not create the QR code. Try again.' : '二维码生成失败，请重试。') : '');
  return <View style={styles.preview}>
    <View style={styles.toolbar}>
      <Pressable accessibilityRole="button" onPress={onBack} style={styles.back}><Text style={styles.backText}>{english ? '‹ Back' : '‹ 返回'}</Text></Pressable>
      <Text accessibilityRole="header" style={styles.heading}>{english ? 'Share preview' : '预览分享图片'}</Text>
    </View>
    <ScrollView style={styles.scroll} contentContainerStyle={styles.canvas}>
      <View ref={poster} nativeID="sentence-share-poster" collapsable={false} style={styles.poster}
        onLayout={event => setWidth(event.nativeEvent.layout.width)}>
        <View style={[styles.masthead, inset, narrow && styles.smallMasthead]}>
          {decoration('book')}
          <Text style={[styles.brand, narrow && styles.smallBrand]}>{siteConfig.productNameZh}</Text>
          <Text style={[styles.brandEn, narrow && styles.smallLabel]}>{siteConfig.productNameEn}</Text>
          <Text style={[styles.category, narrow && styles.smallLabel]}>{category(source, sentence.excerptLabel)}</Text>
        </View>
        <View style={[styles.divider, inset]}>
          <View style={styles.rule} />{decoration('star')}<View style={styles.rule} />
        </View>
        <View style={[styles.quote, inset]}>
          <Text style={[styles.original, longPrimaryText && styles.originalLong]}>{display.primary}</Text>
          {display.translation ? <Text style={styles.translation}>{display.translation}</Text> : null}
        </View>
        {source && details ? <View style={[styles.footer, inset]}>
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
              {details.hasAudio ? <Ionicons name="volume-medium-outline" accessibilityLabel="有原声"
                size={12} color="#40584d" /> : null}
              <Text style={styles.scanLabel}>{details.hasAudio ? '扫码听原声' : '扫码看原句'}</Text>
            </View>
          </View>
        </View> : null}
        {decoration('hills')}
      </View>
    </ScrollView>
    {!previewError && (preparing || busy) ? <ActivityIndicator accessibilityLabel={english ? (loading ? 'Loading source' : 'Creating image') : loading ? '正在读取出处' : '正在生成图片'} /> : null}
    {previewError || exportError ? <Text accessibilityRole="alert" style={styles.error}>{previewError || exportError}</Text> : null}
    {previewError ? <Pressable accessibilityRole="button" style={styles.primary} onPress={() => {
      setQrStatus('loading');
      setArtStatus({});
      setAttempt(value => value + 1);
    }}><Text style={styles.primaryText}>{english ? 'Retry preview' : '重试生成预览'}</Text></Pressable>
      : <Pressable accessibilityRole="button" disabled={busy || preparing} style={[styles.primary, (busy || preparing) && styles.disabled]} onPress={() => void send()}>
        <Text style={styles.primaryText}>{Platform.OS === 'web' ? (english ? 'Download image' : '下载图片') : (english ? 'Share image' : '分享图片')}</Text>
      </Pressable>}
  </View>;
}

const serif = Platform.select({ web: 'Georgia, "Times New Roman", "Songti SC", "Microsoft YaHei", serif', ios: 'Georgia', default: 'serif' });
const styles = StyleSheet.create({
  preview: { flex: 1, gap: 12, backgroundColor: '#ece9df', padding: 12, borderTopLeftRadius: 22, borderTopRightRadius: 22 },
  toolbar: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  back: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 8 },
  backText: { color: '#196659', fontWeight: '600' },
  heading: { color: '#193d36', fontSize: 17, fontWeight: '700' },
  scroll: { flex: 1 },
  canvas: { alignItems: 'center' },
  poster: { backgroundColor: posterTheme.paper, width: '100%', maxWidth: posterTheme.width, paddingTop: 19 },
  masthead: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  book: { width: 44, height: 36 },
  brand: { color: posterTheme.ink, fontSize: 16, fontWeight: '700' },
  brandEn: { color: posterTheme.ink, fontFamily: serif, fontSize: 15 },
  category: { color: posterTheme.ink, fontSize: 14, fontWeight: '700', marginLeft: 'auto' },
  smallMasthead: { gap: 5 },
  smallBook: { width: 33, height: 27 },
  smallBrand: { fontSize: 13 },
  smallLabel: { fontSize: 12 },
  divider: { marginTop: 8, flexDirection: 'row', alignItems: 'center', gap: 4 },
  star: { width: 16, height: 16 },
  rule: { flex: 1, height: 1, backgroundColor: posterTheme.hairline },
  quote: { marginTop: 18, gap: 12 },
  original: { color: posterTheme.title, fontFamily: serif, fontSize: 25, lineHeight: 35, fontWeight: '700' },
  originalLong: { fontSize: 21, lineHeight: 30 },
  translation: { color: '#40584d', fontSize: 16, lineHeight: 25 },
  hills: { width: '100%', aspectRatio: posterTheme.width / posterTheme.compactLandscapeHeight, marginTop: 10 },
  footer: { marginTop: 21, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-end', gap: 12, borderTopWidth: 1, borderTopColor: posterTheme.hairline, paddingTop: 14 },
  source: { flexGrow: 1, flexBasis: 100, gap: 3 },
  version: { color: posterTheme.ink, fontSize: 11, lineHeight: 15, fontWeight: '700' },
  sourceTitle: { color: posterTheme.title, fontSize: 14, lineHeight: 20, fontWeight: '700' },
  sourceTitleEn: { color: posterTheme.title, fontSize: 13, lineHeight: 18, fontWeight: '600' },
  series: { marginTop: 3, gap: 1 },
  caption: { color: '#47675e', fontSize: 12, lineHeight: 17 },
  scan: { alignItems: 'center', flexShrink: 0, marginLeft: 'auto', gap: 3 },
  scanLabel: { color: '#40584d', fontSize: 9, lineHeight: 13 },
  scanCaption: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  primary: { alignSelf: 'center', minHeight: 44, minWidth: 160, paddingHorizontal: 15, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: '#196659' },
  primaryText: { color: '#fff', fontWeight: '700' },
  disabled: { opacity: 0.48 },
  error: { color: '#9f2d2d' },
});
