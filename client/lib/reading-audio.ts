import manifest from '../../data/storybooks-0004-audio.json';
import { claimAudioFocus, registerAudioFocus, releaseAudioFocus } from './audio-focus';

const AUDIO_START_TIMEOUT_MS = 12_000;

export type Voice = 'en' | 'zh';
export type Narration = typeof manifest;
export type Playback = {
  language: Voice;
  position: number;
  single: boolean;
  phase: 'loading' | 'playing' | 'paused' | 'error';
};

// Match the original imported edition without rewriting a reader's SQLite rows.
// A similarly titled user import must never be associated with this recording.
export function readingNarration(id: string, revision: string, chapterId: string) {
  if (manifest.materialId !== id) return null;
  if (revision !== manifest.revision || chapterId !== manifest.chapterId) {
    throw new Error('朗读和正文的版本不一致，请重新打开匹配的读物。');
  }
  return manifest;
}

export function clipUri(voice: Narration, language: Voice, position: number) {
  const file = voice[language].clips[position]?.file;
  if (file !== language + '-' + String(position + 2).padStart(2, '0') + '.mp3') {
    throw new Error('朗读片段缺失或页序不符，请检查故事资源包。');
  }
  return '/local-study-audio/storybooks-0004/' + file;
}

// Only created by a focused Web reader. Reuse the same media element when
// advancing so that mobile browsers can continue the user's playback gesture.
export function createNarrationPlayer(
  voice: Narration,
  notify: (value: Playback | null) => void,
  createAudio: () => HTMLAudioElement = () => new Audio(),
) {
  const owner = Symbol('reading-audio');
  let player: HTMLAudioElement | undefined;
  let request = 0;
  let current: Playback | null = null;
  let rate = 1;
  let end = 0;
  let startTimer: ReturnType<typeof setTimeout> | undefined;
  function cancelStartTimer() {
    clearTimeout(startTimer);
    startTimer = undefined;
  }
  function update(next: Playback | null) {
    current = next;
    notify(next);
  }
  function clear() {
    request++;
    cancelStartTimer();
    if (player) {
      player.onended = player.onerror = null;
      player.pause();
      player.removeAttribute('src');
      player.load();
      player = undefined;
    }
    releaseAudioFocus(owner);
  }
  function stop() {
    clear();
    update(null);
  }
  const unregister = registerAudioFocus(owner, stop);
  function setRate(value: number) {
    if (player) {
      // Browsers reset playbackRate to defaultPlaybackRate when changing src.
      player.defaultPlaybackRate = value;
      player.playbackRate = value;
    }
    rate = value;
  }
  function start(language: Voice, position: number, single: boolean, resume = false) {
    cancelStartTimer();
    claimAudioFocus(owner);
    const id = ++request;
    const item = { language, position, single };
    const failed = () => {
      if (id !== request) return;
      clear();
      update({ ...item, phase: 'error' });
    };
    try {
      const audio = player ??= createAudio();
      if (!resume) audio.src = clipUri(voice, language, position);
      setRate(rate);
      audio.onended = () => {
        if (id !== request) return;
        if (!single && position + 1 < end) start(language, position + 1, false);
        else stop();
      };
      audio.onerror = failed;
      update({ ...item, phase: 'loading' });
      // A stalled media request may never reject play() or fire an error.
      startTimer = setTimeout(failed, AUDIO_START_TIMEOUT_MS);
      void audio.play().then(() => {
        if (id !== request) return;
        cancelStartTimer();
        update({ ...item, phase: 'playing' });
      }).catch(failed);
    } catch { failed(); }
  }
  function play(language: Voice, position: number, limit: number) {
    end = limit;
    start(language, position, false);
  }
  return {
    play, stop, setRate,
    single(language: Voice, position: number) {
      if (current?.language === language && current.position === position && current.phase !== 'error') {
        stop();
      } else {
        start(language, position, true);
      }
    },
    changeVoice(language: Voice) {
      if (!current || current.language === language) return;
      if (current.phase === 'error') return stop();
      if (current.phase === 'paused') {
        // Keep the paragraph and mode, but do not fetch or claim audio focus
        // until the listener resumes in the new language.
        clear();
        update({ ...current, language });
      } else {
        start(language, current.position, current.single);
      }
    },
    toggle(language: Voice, position: number, limit: number) {
      if (!current || current.language !== language || current.phase === 'error') {
        play(language, position, limit);
      } else if (current.phase === 'paused') {
        start(language, current.position, current.single, !!player);
      } else if (player) {
        request++;
        cancelStartTimer();
        player.pause();
        releaseAudioFocus(owner);
        update({ ...current, phase: 'paused' });
      }
    },
    dispose() {
      clear();
      unregister();
    },
  };
}
