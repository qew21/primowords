import { useLayoutEffect, useRef, useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { Modal, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { downloadPoster } from '../lib/download-poster.web';
import type { StoryTurn } from './story-agent';
import { storyShareContent } from './story-share';
import { prepareStoryPoster } from './story-share-poster.web';

type Props = { turn: StoryTurn; english: boolean; onClose: () => void };
const green = '#176457';

export function StorySharePreview({ turn, english, onClose }: Props) {
  const insets = useSafeAreaInsets();
  const canvas = useRef<HTMLCanvasElement>(null);
  const [include, setInclude] = useState(true);
  const [count, setCount] = useState(0);
  const [page, setPage] = useState(0);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const inputLabel = turn.practice ? (english ? 'Show my answer' : '显示我的回答')
    : english ? 'Show question' : '显示我的问题';

  useLayoutEffect(() => {
    if (!canvas.current) return;
    try {
      const poster = prepareStoryPoster(storyShareContent(turn, include));
      poster.draw(canvas.current, page);
      setCount(poster.count);
      setError('');
    } catch {
      setCount(0);
      setError(english ? 'Could not create a preview. Try again.' : '暂时无法生成预览，请重试。');
    }
  }, [turn, include, page, english, retry]);

  function download() {
    if (!canvas.current || !count) return;
    try {
      const title = turn.practice ? '读后练习' : 'AI对话';
      downloadPoster(canvas.current, '原语单词-' + title + (count > 1 ? '-' + (page + 1) : '') + '.png');
      setError('');
    } catch {
      setError(english ? 'Could not save the image. Please try again.' : '图片保存失败，请重试。');
    }
  }

  const title = english ? 'Share image' : '分享图片';
  const close = english ? 'Close' : '关闭分享预览';
  // Prefer a full preview. On short screens keep text readable and let the paper scroll.
  const chromeHeight = insets.top + insets.bottom + 24 + 54 + 68 + 28 + (count > 1 ? 45 : 0);
  return <Modal transparent visible animationType="fade" onRequestClose={onClose}>
    <View style={[s.backdrop, { paddingTop: insets.top + 12, paddingBottom: insets.bottom + 12 }]}>
      <Pressable accessibilityLabel={close} style={StyleSheet.absoluteFill} onPress={onClose} />
      <View style={s.panel}>
        <View style={s.bar}>
          <Text accessibilityRole="header" style={s.heading}>{title}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel={close} onPress={onClose} style={s.icon}>
            <Ionicons name="close" size={22} color="#34564e" />
          </Pressable>
        </View>
        <div key={page} style={{ minHeight: 0, overflowY: 'auto', overscrollBehavior: 'contain', background: '#ebece5', padding: 14 }}>
          <canvas ref={canvas} role="img" aria-label={english ? 'Image preview' : '分享图片预览'}
            style={{ display: count ? 'block' : 'none', margin: '0 auto', width: 'auto', maxWidth: 'min(100%, 480px)',
              height: 'auto', maxHeight: 'max(520px, calc(100dvh - ' + chromeHeight + 'px))',
              boxShadow: '0 2px 12px #253a3114' }} />
        </div>
        {count > 1 ? <View style={s.pages}>
          <Pressable accessibilityRole="button" accessibilityLabel={english ? 'Previous page' : '上一张'}
            style={s.icon} disabled={!page} onPress={() => setPage(page - 1)}>
            <Ionicons name="chevron-back" size={19} color={!page ? '#acbcb8' : green} />
          </Pressable>
          <Text accessibilityLiveRegion="polite" style={s.text}>{page + 1} / {count}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel={english ? 'Next page' : '下一张'}
            style={s.icon} disabled={page === count - 1} onPress={() => setPage(page + 1)}>
            <Ionicons name="chevron-forward" size={19} color={page === count - 1 ? '#acbcb8' : green} />
          </Pressable>
        </View> : null}
        {error ? <Text accessibilityRole="alert" style={s.error}>{error}</Text> : null}
        <View style={[s.bar, s.actions]}>
          <View style={s.option}>
            <Switch accessibilityLabel={inputLabel} value={include} thumbColor="#fff" trackColor={{ false: '#9baea8', true: green }}
              onValueChange={next => { setPage(0); setInclude(next); }} />
            <Text style={s.text}>{inputLabel}</Text>
          </View>
          <Pressable accessibilityRole="button" onPress={count ? download : () => setRetry(retry + 1)} style={s.save}>
            <Ionicons name={count ? 'download-outline' : 'refresh'} size={18} color="white" />
            <Text style={s.saveText}>{count ? (english ? 'Download image' : '下载图片') : (english ? 'Retry' : '重试')}</Text>
          </Pressable>
        </View>
      </View>
    </View>
  </Modal>;
}

const s = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: '#11272288', justifyContent: 'center', alignItems: 'center', paddingHorizontal: 10 },
  panel: { width: '100%', maxWidth: 508, maxHeight: '100%', flexShrink: 1, backgroundColor: '#fff', borderRadius: 20, overflow: 'hidden' },
  bar: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingLeft: 18, paddingRight: 6, minHeight: 54 },
  heading: { color: '#193d36', fontSize: 17, fontWeight: '700' },
  icon: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  actions: { paddingHorizontal: 14, paddingVertical: 12, flexWrap: 'wrap', gap: 8 },
  option: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  text: { color: '#324c44', fontSize: 14 },
  save: { backgroundColor: green, minHeight: 44, borderRadius: 12, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, gap: 6 },
  saveText: { color: '#fff', fontWeight: '600', fontSize: 14 },
  pages: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 10, borderBottomWidth: 1, borderColor: '#e6ecea' },
  error: { color: '#9f2d2d', paddingHorizontal: 18, paddingTop: 12 },
});
