import manifest from '../../data/storybooks-0004-audio.json';
import { claimAudioFocus, registerAudioFocus, releaseAudioFocus } from './audio-focus';

export type Voice = 'en' | 'zh';
export type Narration = typeof manifest;
export type Playback = {
  language: Voice;
  position: number;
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
  function update(next: Playback | null) {
    current = next;
    notify(next);
  }
  function clear() {
    request++;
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
  function play(language: Voice, position: number, end: number, resume = false) {
    claimAudioFocus(owner);
    const id = ++request;
    const failed = () => {
      if (id !== request) return;
      clear();
      update({ language, position, phase: 'error' });
    };
    try {
      const audio = player ??= createAudio();
      if (!resume) audio.src = clipUri(voice, language, position);
      audio.onended = () => {
        if (id !== request) return;
        if (position + 1 < end) play(language, position + 1, end);
        else stop();
      };
      audio.onerror = failed;
      update({ language, position, phase: 'loading' });
      void audio.play().then(() => {
        if (id === request) update({ language, position, phase: 'playing' });
      }).catch(failed);
    } catch { failed(); }
  }
  return {
    play, stop,
    toggle(language: Voice, position: number, end: number) {
      if (!current || current.language !== language || !player) {
        play(language, position, end);
      } else if (current.phase === 'paused') {
        play(language, current.position, end, true);
      } else {
        request++;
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
