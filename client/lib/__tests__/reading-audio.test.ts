import AsyncStorage from '@react-native-async-storage/async-storage';
import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { useReadingNarration } from '../../hooks/useReadingNarration';
import { claimAudioFocus } from '../audio-focus';
import { readingNarration, clipUri, createNarrationPlayer, type Playback } from '../reading-audio';
import { storyPreview } from '../reading-story-preview';
import { QUEST_AUDIO_RATE_KEY, subscribePlaybackRate } from '../reader-playback-rate';

jest.mock('@react-native-async-storage/async-storage', () => ({ getItem: jest.fn(), setItem: jest.fn() }));
jest.mock('react-native', () => ({ Platform: { OS: 'web' } }));
jest.mock('expo-router', () => ({ useFocusEffect: (focus: () => () => void) => require('react').useEffect(focus, [focus]) }));

const book = storyPreview.indexed.material;
const chapter = book.chapters[0];
const voice = readingNarration(book.id, book.revision, chapter.id)!;

function mediaElement() {
  return {
    playbackRate: 1, defaultPlaybackRate: 1,
    src: '', pause: jest.fn(), play: jest.fn(async () => {}), removeAttribute: jest.fn(), load: jest.fn(),
    onended: null as (() => void) | null, onerror: null as (() => void) | null,
  };
}

function fixture() {
  const audio = mediaElement();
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
  expect(results.at(-1)).toEqual({ language: 'zh', position: 7, phase: 'playing', single: false });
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

test('voice switching stays on the current paragraph and keeps the original queue boundary', async () => {
  const { player, audio, results } = fixture();
  player.play('en', 2, 4);
  const oldEnd = audio.onended!;
  const oldFailure = audio.onerror!;
  player.changeVoice('zh');
  oldEnd();
  oldFailure();
  await Promise.resolve();
  expect(results.at(-1)).toEqual({ language: 'zh', position: 2, phase: 'playing', single: false });
  expect(audio.src).toMatch(/zh-04\.mp3$/);
  // Displaying bilingual text instead of English must not restart English audio.
  player.changeVoice('en');
  player.changeVoice('en');
  expect(audio.play).toHaveBeenCalledTimes(3);
  audio.onended!();
  expect(audio.src).toMatch(/en-05\.mp3$/);
  audio.onended!();
  expect(results.at(-1)).toBeNull();
  player.dispose();
});

test('a paused voice switch defers loading and keeps the paragraph until explicit resume', async () => {
  const { player, audio, results } = fixture();
  player.play('en', 3, 5);
  player.toggle('en', 0, 5);
  player.changeVoice('zh');
  await Promise.resolve();
  expect(audio.play).toHaveBeenCalledTimes(1);
  expect(results.at(-1)).toEqual({ language: 'zh', position: 3, phase: 'paused', single: false });
  player.toggle('zh', 1, 8);
  expect(audio.src).toMatch(/zh-05\.mp3$/);
  audio.onended!();
  expect(results.at(-1)?.position).toBe(4);
  audio.onended!();
  expect(results.at(-1)).toBeNull();
  player.dispose();
});

test('single playback stops on the same button, and never advances after word lookup or voice change', async () => {
  const { player, audio, results } = fixture();
  player.play('en', 0, 8);
  const oldEnd = audio.onended!;
  player.single('en', 3);
  oldEnd();
  expect(results.at(-1)?.single).toBe(true);
  player.single('en', 3);
  expect(results.at(-1)).toBeNull();
  player.single('en', 3);
  player.toggle('en', 3, 8);
  claimAudioFocus(Symbol('word'));
  expect(results.at(-1)?.phase).toBe('paused');
  player.toggle('en', 3, 8);
  player.changeVoice('zh');
  await Promise.resolve();
  expect(results.at(-1)).toEqual({ language: 'zh', position: 3, phase: 'playing', single: true });
  audio.onended!();
  expect(results.at(-1)).toBeNull();
  player.single('en', 3);
  audio.onerror!();
  expect(results.at(-1)?.phase).toBe('error');
  player.single('en', 3);
  await Promise.resolve();
  expect(results.at(-1)?.phase).toBe('playing');
  player.dispose();
});

test('preview buttons can switch directly between voices without starting the next paragraph', () => {
  const { player, audio, results } = fixture();
  player.toggle('en', 3, 4);
  player.toggle('en', 3, 4);
  expect(results.at(-1)?.phase).toBe('paused');
  player.toggle('zh', 3, 4);
  expect(audio.src).toMatch(/zh-05\.mp3$/);
  audio.onended!();
  expect(results.at(-1)).toBeNull();
  player.dispose();
});

test('stalled loads can be retried and late media events cannot stop or advance the new request', async () => {
  jest.useFakeTimers();
  const { player, audio, results } = fixture();
  try {
    let finish!: () => void;
    audio.play.mockImplementationOnce(() => new Promise<void>(done => { finish = done; }));
    player.play('en', 1, 8);
    const oldEnd = audio.onended!;
    jest.advanceTimersByTime(12_000);
    expect(results.at(-1)?.phase).toBe('error');
    player.play('zh', 1, 8);
    finish();
    oldEnd();
    await Promise.resolve();
    jest.advanceTimersByTime(12_000);
    expect(results.at(-1)).toEqual({ language: 'zh', position: 1, phase: 'playing', single: false });
    player.single('zh', 2);
    player.toggle('zh', 2, 8);
    jest.advanceTimersByTime(12_000);
    expect(results.at(-1)?.phase).toBe('paused');
  } finally {
    player.dispose();
    jest.useRealTimers();
  }
});

describe('shared quest playback rate', () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  let screen: ReactTestRenderer;
  let reader: ReturnType<typeof useReadingNarration>;
  let audio: ReturnType<typeof mediaElement>;
  function Probe() {
    reader = useReadingNarration(book.id, book.revision, chapter.id);
    return null;
  }
  async function render() {
    await act(async () => { screen = create(createElement(Probe)); });
  }
  beforeEach(() => {
    audio = mediaElement();
    Object.assign(globalThis, { Audio: jest.fn(() => audio) });
    jest.mocked(AsyncStorage.setItem).mockResolvedValue(undefined);
  });
  afterEach(() => {
    act(() => screen.unmount());
    Reflect.deleteProperty(globalThis, 'Audio');
    jest.resetAllMocks();
  });

  test('hydrates before playback, applies immediately and keeps the rate across new clips and modes', async () => {
    jest.mocked(AsyncStorage.getItem).mockResolvedValue('1.25');
    await render();
    expect(AsyncStorage.getItem).toHaveBeenCalledWith(QUEST_AUDIO_RATE_KEY);
    expect(reader.rate).toBe(1.25);
    await act(async () => reader.play('en', 0, 8));
    expect(audio.playbackRate).toBe(1.25);
    act(() => reader.chooseRate(0.75));
    expect(audio.playbackRate).toBe(0.75);
    expect(AsyncStorage.setItem).toHaveBeenCalledWith(QUEST_AUDIO_RATE_KEY, '0.75');
    audio.playbackRate = 1;
    await act(async () => audio.onended!());
    expect(audio.playbackRate).toBe(0.75);
    expect(audio.defaultPlaybackRate).toBe(0.75);
    await act(async () => reader.single('zh', 2));
    expect(audio.playbackRate).toBe(0.75);
    expect(reader.state?.single).toBe(true);
    expect(reader.error).toBe('');
  });

  test('manual change wins over late hydration; write failure is visible and the same rate can be retried', async () => {
    let resolve!: (value: string) => void;
    jest.mocked(AsyncStorage.getItem).mockReturnValue(new Promise(done => { resolve = done; }));
    jest.mocked(AsyncStorage.setItem).mockRejectedValueOnce(new Error('quota'));
    await render();
    const task = jest.fn();
    const unsubscribe = subscribePlaybackRate(task);
    await act(async () => reader.chooseRate(1.75));
    await act(async () => resolve('0.5'));
    expect(reader.rate).toBe(1.75);
    expect(reader.error).toContain('未能保存');
    expect(task).not.toHaveBeenCalled();
    await act(async () => reader.chooseRate(1.75));
    expect(AsyncStorage.setItem).toHaveBeenCalledTimes(2);
    expect(reader.error).toBe('');
    expect(task).toHaveBeenCalledWith(1.75);
    unsubscribe();
    await act(async () => reader.chooseRate(1.25));
    expect(task).toHaveBeenCalledTimes(1);
  });

  test('invalid persisted speed is visible and can be repaired by selecting a supported rate', async () => {
    jest.mocked(AsyncStorage.getItem).mockResolvedValue('9');
    await render();
    expect(reader.error).toContain('无效');
    expect(AsyncStorage.setItem).not.toHaveBeenCalled();
    await act(async () => reader.chooseRate(1));
    expect(reader.error).toBe('');
    expect(AsyncStorage.setItem).toHaveBeenCalledWith(QUEST_AUDIO_RATE_KEY, '1');
  });

  test('a storage read failure is visible until a successful manual choice', async () => {
    jest.mocked(AsyncStorage.getItem).mockRejectedValue(new Error('unavailable'));
    await render();
    expect(reader.error).toContain('读取播放速度失败');
    await act(async () => reader.chooseRate(1.5));
    expect(reader.rate).toBe(1.5);
    expect(reader.error).toBe('');
  });
});
