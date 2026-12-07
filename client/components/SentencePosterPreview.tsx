import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import qrcode from 'qrcode-generator';
import type { SavedSentenceSource } from '../../shared/saved-sentences';
import { exportSentencePoster } from '../lib/export-sentence-poster';
import { sharedSentenceUrl } from '../lib/shared-sentence';
import { resolveSavedSentenceContent, type SavedSentenceContent } from '../lib/saved-sentence-content';
import type { SentenceContext } from './SentenceWordPanel';

const QR_MODULE_SIZE = 1.25;
const QR_QUIET_ZONE = 4;

function PosterCode({ url }: { url: string }) {
  const { size, runs } = useMemo(() => {
    const code = qrcode(0, 'M');
    code.addData(url);
    code.make();
    const size = code.getModuleCount();
    const runs: { row: number; start: number; length: number }[] = [];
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
    return { size, runs };
  }, [url]);
  const edge = (size + QR_QUIET_ZONE * 2) * QR_MODULE_SIZE;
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
  const [details, setDetails] = useState<SavedSentenceContent | null>(null);
  const [loading, setLoading] = useState(Boolean(source));
  const [busy, setBusy] = useState(false);
  const [sourceError, setSourceError] = useState('');
  const [exportError, setExportError] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!source) return;
    let current = true;
    setLoading(true);
    setSourceError('');
    void resolveSavedSentenceContent(source).then((result) => {
      if (!result || (!result.en.trim() && !result.zh.trim())) throw new Error('找不到这句的原始出处。');
      if (current) setDetails(result);
    }).catch((error: unknown) => {
      if (current) setSourceError(error instanceof Error ? error.message : '无法读取出处，请重试。');
    }).finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [attempt, source]);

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

  const text = details ?? sentence;
  const quest = details?.quest;
  const titleEn = quest?.title.en.trim();
  const seriesZh = quest?.seriesTitle?.zh.trim();
  const seriesEn = quest?.seriesTitle?.en.trim();
  return <View style={styles.preview}>
    <View style={styles.toolbar}>
      <Pressable accessibilityRole="button" onPress={onBack} style={styles.back}><Text style={styles.backText}>‹ 返回</Text></Pressable>
      <Text accessibilityRole="header" style={styles.heading}>预览分享图片</Text>
    </View>
    <ScrollView style={styles.scroll} contentContainerStyle={styles.canvas}>
      <View ref={poster} collapsable={false} style={styles.poster}>
        <View style={styles.rule} />
        <Text style={styles.brand}>原语单词</Text>
        {text.en ? <Text style={styles.original}>{text.en}</Text> : null}
        {text.zh ? <Text style={[styles.translation, !text.en && styles.original]}>{text.zh}</Text> : null}
        {source && details ? <View style={styles.footer}>
          <View style={styles.source}>
            {quest ? <Text style={styles.version}>版本 {quest.version}</Text> : null}
            <Text style={styles.sourceTitle}>{details.title}</Text>
            {titleEn && titleEn !== details.title.trim() ? <Text style={styles.sourceTitleEn}>{titleEn}</Text> : null}
            {seriesZh || seriesEn ? <View style={styles.series}>
              <Text style={styles.caption}>系列 · {seriesZh || seriesEn}</Text>
              {seriesZh && seriesEn && seriesZh !== seriesEn ? <Text style={styles.caption}>{seriesEn}</Text> : null}
            </View> : null}
            {details.speaker ? <Text style={styles.caption}>{details.speaker}</Text> : null}
          </View>
          <View style={styles.scan}>
            <PosterCode url={sharedSentenceUrl(source)} />
            <Text style={styles.scanLabel}>扫码看原句</Text>
          </View>
        </View> : null}
      </View>
    </ScrollView>
    {loading || busy ? <ActivityIndicator accessibilityLabel={loading ? '正在读取出处' : '正在生成图片'} /> : null}
    {sourceError || exportError ? <Text accessibilityRole="alert" style={styles.error}>{sourceError || exportError}</Text> : null}
    {sourceError ? <Pressable accessibilityRole="button" style={styles.primary} onPress={() => setAttempt(value => value + 1)}><Text style={styles.primaryText}>重新读取出处</Text></Pressable>
      : <Pressable accessibilityRole="button" disabled={busy || loading} style={[styles.primary, (busy || loading) && styles.disabled]} onPress={() => void send()}>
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
  poster: { backgroundColor: '#fffdf5', width: '100%', maxWidth: 480, padding: 25, gap: 16 },
  rule: { width: 44, height: 4, backgroundColor: '#196659' },
  brand: { color: '#196659', fontSize: 13, fontWeight: '700' },
  original: { color: '#193d36', fontSize: 24, lineHeight: 33, fontWeight: '700' },
  translation: { color: '#40584d', fontSize: 17, lineHeight: 27 },
  footer: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-end', gap: 12, borderTopWidth: 1, borderTopColor: '#b6c7b9', paddingTop: 14 },
  source: { flexGrow: 1, flexBasis: 112, gap: 3 },
  version: { color: '#196659', fontSize: 10, lineHeight: 14, fontWeight: '700' },
  sourceTitle: { color: '#193d36', fontSize: 15, lineHeight: 21, fontWeight: '700' },
  sourceTitleEn: { color: '#193d36', fontSize: 12, lineHeight: 17, fontWeight: '600' },
  series: { marginTop: 3, gap: 1 },
  caption: { color: '#40584d', fontSize: 12, lineHeight: 17 },
  scan: { alignItems: 'center', flexShrink: 0, marginLeft: 'auto', gap: 3 },
  scanLabel: { color: '#40584d', fontSize: 9, lineHeight: 13 },
  primary: { alignSelf: 'center', minHeight: 44, minWidth: 160, paddingHorizontal: 15, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: '#196659' },
  primaryText: { color: '#fff', fontWeight: '700' },
  disabled: { opacity: 0.48 },
  error: { color: '#9f2d2d' },
});
