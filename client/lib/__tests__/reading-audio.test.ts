import { claimAudioFocus } from '../audio-focus';
import { readingNarration, clipUri, createNarrationPlayer, type Playback } from '../reading-audio';
import { storyPreview } from '../reading-story-preview';

const book = storyPreview.indexed.material;
const chapter = book.chapters[0];
const voice = readingNarration(book.id, book.revision, chapter.id)!;

function fixture() {
  const audio = {
    src: '', pause: jest.fn(), play: jest.fn(async () => {}), removeAttribute: jest.fn(), load: jest.fn(),
    onended: null as (() => void) | null, onerror: null as (() => void) | null,
  };
  const results: (Playback | null)[] = [];
  const player = createNarrationPlayer(voice, value => results.push(value), () => audio as unknown as HTMLAudioElement);
  return { player, audio, results };
}

test('recordings are matched by the saved edition and paragraph, never by title', () => {
  expect(readingNarration('another', book.revision, chapter.id)).toBeNull();
  expect(() => readingNarration(book.id, 'older', chapter.id)).toThrow('版本');
  expect(() => readingNarration(book.id, book.revision, 'other')).toThrow('版本');
  expect(() => clipUri(voice, 'zh', 8)).toThrow('缺失');
  expect(clipUri(voice, 'en', 0)).toMatch(/en-02\.mp3$/);
  expect(clipUri(voice, 'zh', 7)).toMatch(/zh-09\.mp3$/);
});

test('a single preview ends after the excerpt, the reader advances through all remaining clips', async () => {
  const { player, audio, results } = fixture();
  player.play('en', 3, 4);
  await Promise.resolve();
  expect(results.at(-1)?.phase).toBe('playing');
  audio.onended!();
  expect(results.at(-1)).toBeNull();
  player.play('zh', 6, 8);
  audio.onended!();
  await Promise.resolve();
  expect(results.at(-1)).toEqual({ language: 'zh', position: 7, phase: 'playing' });
  audio.onended!();
  expect(results.at(-1)).toBeNull();
  player.dispose();
});

test('blur and focus changes invalidate play promises and late events without advancing the reader', async () => {
  const { player, audio, results } = fixture();
  player.play('en', 1, 8);
  const ended = audio.onended!;
  claimAudioFocus(Symbol('word'));
  ended();
  await Promise.resolve();
  expect(audio.play).toHaveBeenCalledTimes(1);
  expect(results.at(-1)).toBeNull();
  player.play('zh', 0, 8);
  const previous = results.length;
  player.dispose();
  await Promise.resolve();
  expect(results.length).toBe(previous);
  expect(audio.onended).toBeNull();
  expect(audio.pause).toHaveBeenCalledTimes(2);
});

test('pause preserves position, failures are visible and retry plays the original recording', async () => {
  const { player, audio, results } = fixture();
  player.toggle('en', 3, 8);
  player.toggle('en', 4, 8);
  await Promise.resolve();
  expect(results.at(-1)?.phase).toBe('paused');
  player.toggle('en', 4, 8);
  await Promise.resolve();
  expect(results.at(-1)?.position).toBe(3);
  audio.onerror!();
  expect(results.at(-1)?.phase).toBe('error');
  player.toggle('en', 3, 8);
  await Promise.resolve();
  expect(results.at(-1)?.phase).toBe('playing');
  expect(audio.src).toMatch(/en-05\.mp3$/);
  player.dispose();
});
