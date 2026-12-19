import { readVoicePlaybackRate, VoicePlaybackRateError } from '../lib/voice-playback-rate';
import { actionFailure } from '../lib/action-message';
import { useOptionalAppPreferences } from '../lib/app-preferences';
import siteConfig from '../../shared/public-site-config.json';
import { useLocalSearchParams } from 'expo-router';
import { createElement, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { SavedSentenceSource } from '../../shared/saved-sentences';
import { restoreAuthentication, updateSavedSentence } from '../lib/api';
import { resolveSavedSentenceContent, type SavedSentenceContent } from '../lib/saved-sentence-content';
import { readSharedSentenceParams, sharedSentenceParams, sharedSentenceReaderHref } from '../lib/shared-sentence';
import { resolveSharedSentenceAudioUrl } from '../lib/shared-sentence-audio';
import { presentSentence, readSentencePresentation, type SentencePresentation } from '../lib/sentence-presentation';
import { hasCurrentPrivacyConsent } from '../lib/privacy-consent';

type Action = 'save' | 'reader';

export default function SharedSentenceScreen() {
  const english = useOptionalAppPreferences()?.locale === 'en';
  const { kind, source, lang } = useLocalSearchParams<{ kind?: string; source?: string; lang?: string }>();
  const presentation = readSentencePresentation(lang);
  const target = useMemo(() => readSharedSentenceParams(kind, source), [kind, source]);
  if (Platform.OS !== 'web' || !target || !presentation) return <View style={styles.screen}><Text style={styles.error}>{english ? 'Invalid link to this line.' : '这条台词链接无效。'}</Text></View>;
  return <SharedSentence key={`${source}:${presentation}`} source={target} presentation={presentation} />;
}

function SharedSentence({ source, presentation }: { source: SavedSentenceSource; presentation: SentencePresentation }) {
  const english = useOptionalAppPreferences()?.locale === 'en';
  const actionLabel = english ? { save: 'Save sentence', reader: 'Open source' } : { save: '收藏这句', reader: '查看完整出处' };
  const [attempt, setAttempt] = useState(0);
  const [content, setContent] = useState<SavedSentenceContent | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(true);
  const [contentError, setContentError] = useState('');
  const [audioError, setAudioError] = useState('');
  const [actionError, setActionError] = useState('');
  const [saved, setSaved] = useState(false);
  const [prompt, setPrompt] = useState<Action | null>(null);
  const [busy, setBusy] = useState(false);
  const actionPending = useRef(false);
  const audio = useRef<HTMLAudioElement>(null);

  useEffect(() => {
    let current = true;
    setLoading(true);
    setContentError('');
    setAudioError('');
    setAudioUrl(null);
    setPlaying(false);
    void resolveSavedSentenceContent(source, english ? 'en' : 'zh', presentation).then(async (result) => {
      if (!current) return;
      if (!result || !presentSentence(result, presentation).primary) throw new Error(english ? 'Text unavailable in this language. Share the original line again.' : '这句台词所选语言的文本不可用，请从原出处重新分享。');
      setContent(result);
      setLoading(false);
      try {
        const url = await resolveSharedSentenceAudioUrl(source, result, presentation);
        if (current) setAudioUrl(url);
      } catch (error: unknown) {
        if (current) setAudioError(actionFailure(error, english ? 'Could not load audio. Try again.' : '无法读取原声，请重试。'));
      }
    }).catch((error: unknown) => {
      if (current) {
        setContentError(actionFailure(error, english ? 'Could not load this line. Try again.' : '台词加载失败，请重试。'));
        setLoading(false);
      }
    });
    return () => { current = false; };
  }, [attempt, english, presentation, source]);

  const act = async (action: Action) => {
    if (actionPending.current) return;
    actionPending.current = true;
    setBusy(true);
    setActionError('');
    try {
      if (!await hasCurrentPrivacyConsent() || !await restoreAuthentication()) {
        setPrompt(action);
        return;
      }
      // Open the exact reader URL after the protected stack initializes.
      if (action === 'reader') window.location.assign(sharedSentenceReaderHref(source));
      else {
        await updateSavedSentence('add', source);
        setSaved(true);
      }
    } catch (error: unknown) {
      setActionError(actionFailure(error, english ? 'Could not complete this action. Try again.' : '操作失败，请重试。'));
    } finally {
      actionPending.current = false;
      setBusy(false);
    }
  };

  const toggleAudio = async () => {
    const player = audio.current;
    if (!player) return;
    if (!player.paused) {
      player.pause();
      return;
    }
    setAudioError('');
    try {
      const rate = await readVoicePlaybackRate();
      if (audio.current !== player) return;
      player.playbackRate = rate;
      await player.play();
    } catch (caught) {
      if (audio.current !== player) return;
      setAudioError(caught instanceof VoicePlaybackRateError ? caught.messageFor(english)
        : english ? 'Could not play audio. Check your connection and try again.' : '原声播放失败，请检查网络后重试。');
    }
  };

  const display = content && presentSentence(content, presentation);
  return <ScrollView style={styles.screen} contentContainerStyle={styles.body}>
    <View style={styles.card}>
      <Text style={styles.brand}>{english ? siteConfig.productTitleEn : siteConfig.productNameZh}</Text>
      {loading ? <ActivityIndicator accessibilityLabel={english ? 'Loading dialogue' : '正在加载台词'} /> : null}
      {contentError ? <Text accessibilityRole="alert" style={styles.error}>{contentError}</Text> : null}
      {content ? <>
        <Text accessibilityRole="header" style={styles.title}>{content.title}</Text>
        {content.speaker ? <Text style={styles.speaker}>{content.speaker}</Text> : null}
        {display?.primary ? <Text selectable style={styles.original}>{display.primary}</Text> : null}
        {display?.translation ? <Text selectable style={styles.translation}>{display.translation}</Text> : null}
        {audioUrl ? <>
          {createElement('audio', {
            key: audioUrl,
            ref: audio,
            src: audioUrl,
            preload: 'none',
            onPlaying: () => setPlaying(true),
            onPause: () => setPlaying(false),
            onEnded: () => setPlaying(false),
            onError: () => {
              setPlaying(false);
              setAudioError(english ? 'Could not play audio. Check your connection and try again.' : '原声播放失败，请检查网络后重试。');
            },
          })}
          <Pressable accessibilityRole="button" onPress={() => void toggleAudio()} style={styles.play}>
            <Text style={styles.buttonText}>{english ? (playing ? 'Pause' : 'Play') : playing ? '暂停原声' : '播放原声'}</Text>
          </Pressable>
        </> : null}
        <View style={styles.actions}>
          <Pressable accessibilityRole="button" disabled={busy || saved} onPress={() => void act('save')} style={styles.secondary}>
            <Text style={styles.secondaryText}>{saved ? (english ? 'Saved' : '已收藏') : actionLabel.save}</Text>
          </Pressable>
          <Pressable accessibilityRole="button" disabled={busy} onPress={() => void act('reader')} style={styles.secondary}>
            <Text style={styles.secondaryText}>{actionLabel.reader}</Text>
          </Pressable>
        </View>
      </> : null}
      {actionError ? <Text accessibilityRole="alert" style={styles.error}>{actionError}</Text> : null}
      {audioError ? <Text accessibilityRole="alert" style={styles.error}>{audioError}</Text> : null}
      {contentError || audioError ? <Pressable accessibilityRole="button" onPress={() => setAttempt(value => value + 1)} style={styles.secondary}><Text style={styles.secondaryText}>{english ? 'Retry' : '重试'}</Text></Pressable> : null}
    </View>
    {prompt ? <Modal visible transparent onRequestClose={() => setPrompt(null)}>
      <View style={styles.backdrop}>
        <View style={styles.prompt} accessibilityViewIsModal>
          <Text accessibilityRole="header" style={styles.title}>{english ? (prompt === 'save' ? 'Sign in to save this sentence' : 'Sign in to read the full text') : `登录后可${actionLabel[prompt]}`}</Text>
          <View style={styles.actions}>
            <Pressable accessibilityRole="button" onPress={() => setPrompt(null)} style={styles.secondary}><Text style={styles.secondaryText}>{english ? 'Cancel' : '取消'}</Text></Pressable>
            <Pressable accessibilityRole="button" style={styles.button} onPress={() => {
              setPrompt(null);
              // A new document keeps the return query intact while the privacy gate mounts.
              window.location.assign(`/login?${new URLSearchParams({ ...sharedSentenceParams(source, presentation), shareAction: prompt })}`);
            }}><Text style={styles.buttonText}>{english ? 'Sign in' : '去登录'}</Text></Pressable>
          </View>
        </View>
      </View>
    </Modal> : null}
  </ScrollView>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#ece9df' },
  body: { paddingHorizontal: 18, paddingVertical: 40, alignItems: 'center' },
  card: { width: '100%', maxWidth: 590, borderRadius: 24, padding: 24, gap: 16, backgroundColor: '#fffdf5' },
  brand: { color: '#196659', fontSize: 14, fontWeight: '700' },
  title: { color: '#193d36', fontSize: 23, fontWeight: '700' },
  speaker: { color: '#366056', fontSize: 15 },
  original: { color: '#142e29', fontSize: 25, lineHeight: 35, fontWeight: '600' },
  translation: { color: '#344c45', fontSize: 19, lineHeight: 30 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  button: { backgroundColor: '#196659', paddingHorizontal: 16, minHeight: 44, justifyContent: 'center', borderRadius: 12 },
  play: { backgroundColor: '#196659', minHeight: 48, paddingHorizontal: 18, justifyContent: 'center', alignSelf: 'flex-start', borderRadius: 12 },
  buttonText: { color: '#fff', fontWeight: '600' },
  secondary: { backgroundColor: '#e5eee6', paddingHorizontal: 16, minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start', borderRadius: 12 },
  secondaryText: { color: '#134a40', fontWeight: '600' },
  error: { color: '#9f2d2d', padding: 8 },
  backdrop: { flex: 1, backgroundColor: '#10221fa0', justifyContent: 'center', alignItems: 'center', padding: 20 },
  prompt: { width: '100%', maxWidth: 360, backgroundColor: '#fffdf5', borderRadius: 20, padding: 24, gap: 20 },
});
