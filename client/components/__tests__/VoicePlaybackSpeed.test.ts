import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { VoicePlaybackRateSheet } from '../VoicePlaybackRateSheet';
import { SavedVoiceAudioButton } from '../SavedVoiceAudioButton.web';
import { DialoguePlaybackButton } from '../DialoguePlaybackButton';
import { startLocalQuestSpeech } from '../../lib/local-quest-speech';
import { getCachedQuestAudioUri } from '../../lib/quest-audio-cache';
import { recordAppLog } from '../../lib/app-logger';

jest.mock('react-native', () => ({
  Platform: { OS: 'web' }, StyleSheet: { create: (styles: unknown) => styles },
  Modal: 'Modal', Text: 'Text', View: 'View', TouchableOpacity: 'TouchableOpacity',
}));
jest.mock('expo-router', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  return { useFocusEffect: (effect: () => (() => void) | void) => React.useEffect(effect, [effect]) };
});
jest.mock('@react-native-async-storage/async-storage', () => ({ getItem: async () => '1.25', setItem: jest.fn() }));
jest.mock('../AppThemeProvider', () => ({ useThemeStyles: () => ({}) }));
jest.mock('../SelectionSheet', () => ({ SelectionSheet: 'SelectionSheet' }));
jest.mock('../DialoguePlaybackButton', () => ({ DialoguePlaybackButton: () => null }));
jest.mock('../../lib/local-quest-speech', () => ({ startLocalQuestSpeech: jest.fn() }));
jest.mock('../../lib/quest-audio-cache', () => ({ getCachedQuestAudioUri: jest.fn() }));
jest.mock('../../lib/app-logger', () => ({ recordAppLog: jest.fn() }));
jest.mock('../../theme', () => ({}));

const previousAudio = globalThis.Audio;
let screen: ReactTestRenderer | null = null;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  jest.clearAllMocks();
});
afterEach(() => {
  if (screen) act(() => screen!.unmount());
  screen = null;
  globalThis.Audio = previousAudio;
});

test('a speed change reaches an already mounted sentence button and the next recording', async () => {
  const cancel = jest.fn();
  jest.mocked(startLocalQuestSpeech).mockReturnValue(cancel);
  const close = jest.fn();
  const error = jest.fn();
  const button = createElement(SavedVoiceAudioButton, {
    dialogue: { id: 48, language: 'ja-JP', speechText: 'こんにちは' }, locale: 'zh', onErrorChange: error,
  });
  await act(async () => {
    screen = create(createElement('View', null, button, createElement(VoicePlaybackRateSheet, { english: false, onClose: close })));
  });
  await act(async () => screen!.root.findByProps({ accessibilityLabel: '播放速度 0.75 倍' }).props.onPress());
  expect(close).toHaveBeenCalledTimes(1);
  expect(screen!.root.findByProps({ accessibilityLabel: '播放速度 0.75 倍' }).props.accessibilityState.checked).toBe(true);
  await act(async () => screen!.root.findByType(DialoguePlaybackButton).props.onPress());
  expect(startLocalQuestSpeech).toHaveBeenCalledWith('こんにちは', 'ja-JP', 0.75, expect.any(Object));
  expect(getCachedQuestAudioUri).not.toHaveBeenCalled();

  const play = jest.fn();
  const pause = jest.fn();
  const audio = { play, pause, load: jest.fn(), removeAttribute: jest.fn(), playbackRate: 1 };
  globalThis.Audio = jest.fn(() => audio) as unknown as typeof Audio;
  await act(async () => screen!.update(createElement(SavedVoiceAudioButton, {
    uri: 'https://example.org/voice.mp3', locale: 'zh', onErrorChange: error,
  })));
  expect(cancel).toHaveBeenCalledTimes(1);
  await act(async () => screen!.root.findByType(DialoguePlaybackButton).props.onPress());
  expect(audio.playbackRate).toBe(0.75);
  expect(play).toHaveBeenCalledTimes(1);
  act(() => screen!.unmount());
  screen = null;
  expect(pause).toHaveBeenCalledTimes(1);
  expect(error).toHaveBeenCalledWith(null);
});

test('changing sentences while the recording is loading cannot start the old line', async () => {
  let finish!: (value: string) => void;
  jest.mocked(getCachedQuestAudioUri).mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  globalThis.Audio = jest.fn() as unknown as typeof Audio;
  await act(async () => {
    screen = create(createElement(SavedVoiceAudioButton, {
      dialogue: { id: 99, language: 'en-US' }, locale: 'zh', onErrorChange: jest.fn(),
    }));
  });
  act(() => { void screen!.root.findByType(DialoguePlaybackButton).props.onPress(); });
  act(() => screen!.unmount());
  screen = null;
  await act(async () => finish('https://example.org/old.mp3'));
  expect(globalThis.Audio).not.toHaveBeenCalled();
});

test('speech synthesis diagnostics stay in the log and the user can play again', async () => {
  const onErrorChange = jest.fn();
  const failure = new Error('Audio device not available: internal-device-id');
  jest.mocked(startLocalQuestSpeech).mockReturnValue(jest.fn());
  await act(async () => {
    screen = create(createElement(SavedVoiceAudioButton, {
      dialogue: { id: 7, language: 'en-US', speechText: 'Hello' }, locale: 'zh', onErrorChange,
    }));
  });
  const press = () => screen!.root.findByType(DialoguePlaybackButton).props.onPress();
  await act(async () => press());
  act(() => jest.mocked(startLocalQuestSpeech).mock.calls[0][3].onError(failure));
  expect(recordAppLog).toHaveBeenCalledWith('warn', expect.arrayContaining([failure]));
  expect(onErrorChange).toHaveBeenLastCalledWith('暂时无法播放，请重试。');
  await act(async () => press());
  expect(onErrorChange).toHaveBeenLastCalledWith(null);
  expect(startLocalQuestSpeech).toHaveBeenCalledTimes(2);
});

test('a rejected recording request returns a localised retry prompt only', async () => {
  const onErrorChange = jest.fn();
  const failure = new Error('SQLITE_BUSY unable to open /private/cache/recording');
  jest.mocked(getCachedQuestAudioUri).mockRejectedValueOnce(failure);
  await act(async () => {
    screen = create(createElement(SavedVoiceAudioButton, {
      dialogue: { id: 9, language: 'en-US' }, locale: 'en', onErrorChange,
    }));
  });
  await act(async () => screen!.root.findByType(DialoguePlaybackButton).props.onPress());
  expect(recordAppLog).toHaveBeenCalledWith('warn', expect.arrayContaining([failure]));
  expect(onErrorChange.mock.calls).toEqual([[null], ['Could not play audio. Try again.']]);
});
