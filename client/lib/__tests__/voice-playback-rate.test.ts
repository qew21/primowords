const mockGetItem = jest.fn();
const mockSetItem = jest.fn();
let mockOs = 'web';
jest.mock('react-native', () => ({ Platform: { get OS() { return mockOs; } } }));
jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: mockGetItem, setItem: mockSetItem,
}));

beforeEach(() => {
  jest.resetModules();
  mockOs = 'web';
  mockGetItem.mockReset().mockResolvedValue(null);
  mockSetItem.mockReset().mockResolvedValue(undefined);
});

test('a device without a preference uses normal speed, and concurrent buttons share the read', async () => {
  const { readVoicePlaybackRate } = await import('../voice-playback-rate');
  await expect(Promise.all([readVoicePlaybackRate(), readVoicePlaybackRate()])).resolves.toEqual([1, 1]);
  expect(mockGetItem.mock.calls).toEqual([['questAudioPlaybackRate'], ['genshinCharacterVoicePlaybackRate:v1']]);
});

test('an existing reader preference takes precedence over the old character setting', async () => {
  const { readVoicePlaybackRate } = await import('../voice-playback-rate');
  mockGetItem.mockResolvedValueOnce('1.25').mockResolvedValueOnce('0.75');
  await expect(readVoicePlaybackRate()).resolves.toBe(1.25);
  expect(mockGetItem).toHaveBeenCalledTimes(1);
});

test('a character-only choice survives the upgrade until the next successful selection', async () => {
  const { readVoicePlaybackRate, saveVoicePlaybackRate } = await import('../voice-playback-rate');
  mockGetItem.mockResolvedValueOnce(null).mockResolvedValueOnce('0.75');
  await expect(readVoicePlaybackRate()).resolves.toBe(0.75);
  mockSetItem.mockRejectedValueOnce(new Error('storage unavailable'));
  await expect(saveVoicePlaybackRate(2)).rejects.toThrow('storage unavailable');
  await expect(readVoicePlaybackRate()).resolves.toBe(0.75);
  await saveVoicePlaybackRate(2);
  expect(mockSetItem).toHaveBeenLastCalledWith('questAudioPlaybackRate', '2');
  await expect(readVoicePlaybackRate()).resolves.toBe(2);
});

test('a slow startup read cannot undo an explicit selection', async () => {
  const { readVoicePlaybackRate, saveVoicePlaybackRate } = await import('../voice-playback-rate');
  let resolve!: (value: string) => void;
  mockGetItem.mockReturnValueOnce(new Promise(done => { resolve = done; }));
  const pending = readVoicePlaybackRate();
  await saveVoicePlaybackRate(1.75);
  resolve('1');
  await expect(pending).resolves.toBe(1.75);
  await expect(readVoicePlaybackRate()).resolves.toBe(1.75);
});

test('malformed settings and read failures surface and can be retried', async () => {
  const { readVoicePlaybackRate, VoicePlaybackRateError } = await import('../voice-playback-rate');
  mockGetItem.mockResolvedValueOnce('bad').mockRejectedValueOnce(new Error('storage unavailable')).mockResolvedValueOnce('1.5');
  await expect(readVoicePlaybackRate()).rejects.toBeInstanceOf(VoicePlaybackRateError);
  await expect(readVoicePlaybackRate()).rejects.toBeInstanceOf(VoicePlaybackRateError);
  await expect(readVoicePlaybackRate()).resolves.toBe(1.5);
  expect(mockGetItem.mock.calls).toEqual(Array(3).fill(['questAudioPlaybackRate']));
});

test('Harmony offers only the rates supported by its player and can repair an old 0.5 setting', async () => {
  mockOs = 'harmony';
  const { readVoicePlaybackRate, saveVoicePlaybackRate, VOICE_PLAYBACK_RATES, VoicePlaybackRateError } = await import('../voice-playback-rate');
  expect(VOICE_PLAYBACK_RATES).toEqual([0.75, 1, 1.25, 1.5, 1.75, 2]);
  mockGetItem.mockResolvedValueOnce('0.5');
  await expect(readVoicePlaybackRate()).rejects.toBeInstanceOf(VoicePlaybackRateError);
  await expect(saveVoicePlaybackRate(0.5)).rejects.toThrow('Unsupported playback speed');
  expect(mockSetItem).not.toHaveBeenCalled();
  await saveVoicePlaybackRate(0.75);
  await expect(readVoicePlaybackRate()).resolves.toBe(0.75);
});
