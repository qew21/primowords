import { createElement, createRef, useImperativeHandle } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { recordAppLog } from '../../lib/app-logger';
import { readLocalQuestVersions } from '../../lib/quest-content-store';
import { readKoreanReaderScope, readReaderAsset } from '../../lib/reader-locale-asset';
import { useBundledVoiceAudioIds, useKoreanReaderLocales } from '../../lib/reader-locales';
import { loadLocalBattleVoiceCatalogAsync } from '../../lib/battle-voice-store';
import { useArchivePosition } from '../useArchivePosition';
import { useQuestVersions } from '../useQuestVersions';
import { useBattleVoiceCatalog } from '../useBattleVoiceCatalog';

jest.mock('react-native', () => ({ Platform: { OS: 'web' } }));
jest.mock('@react-native-async-storage/async-storage', () => ({ getItem: jest.fn(), setItem: jest.fn() }));
jest.mock('../../lib/app-logger', () => ({ recordAppLog: jest.fn() }));
let mockLocale = 'en';
jest.mock('../../lib/app-preferences', () => ({ useAppPreferences: () => ({ locale: mockLocale }) }));
jest.mock('../../lib/reader-locale-asset', () => ({ readKoreanReaderScope: jest.fn(), readReaderAsset: jest.fn() }));
jest.mock('../../lib/quest-content-store', () => ({ readLocalQuestVersions: jest.fn() }));
jest.mock('../../lib/battle-voice-store', () => ({ loadLocalBattleVoiceCatalogAsync: jest.fn() }));
jest.mock('../../lib/reading-progress', () => ({
  getReadingProgressSnapshot: () => ({ account: 'reader' }),
  subscribeReadingProgress: () => () => {},
}));

let view: ReactTestRenderer;
const failure = new Error('数据库故障 SQLITE_BUSY /private/store');
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  mockLocale = 'en';
  jest.clearAllMocks();
});
afterEach(() => act(() => view.unmount()));

// Expose only the last committed render, including after a retry or locale change.
function observeReader<T>(useSnapshot: () => T) {
  const ref = createRef<T>();
  function Reader() {
    const snapshot = useSnapshot();
    useImperativeHandle(ref, () => snapshot, [snapshot]);
    return null;
  }
  return { Reader, read: () => ref.current! };
}

test('a failed position read never interrupts reading or overwrites the last position', async () => {
  jest.mocked(AsyncStorage.getItem).mockRejectedValueOnce(failure);
  const { Reader, read } = observeReader(function usePosition() {
    return useArchivePosition({ current: null }, 'books:1:EN');
  });
  await act(async () => { view = create(createElement(Reader)); });
  const position = read();
  expect(recordAppLog).toHaveBeenCalledWith('warn', expect.arrayContaining([failure]));
  expect(position).not.toHaveProperty('error');
  position.onViewport(200);
  position.onSize(800);
  position.onScroll({ nativeEvent: { contentOffset: { y: 60 } } } as Parameters<typeof position.onScroll>[0]);
  act(() => view.update(createElement('View')));
  expect(AsyncStorage.setItem).not.toHaveBeenCalled();
});

test('version and voice catalog failures stay local to each control and version retry recovers', async () => {
  const versions = [{ version: '1.0', date: '2020-09-28', addedCount: 3, questCount: 3 }];
  jest.mocked(readLocalQuestVersions).mockRejectedValueOnce(failure).mockResolvedValueOnce(versions);
  jest.mocked(loadLocalBattleVoiceCatalogAsync).mockRejectedValueOnce(failure);
  const { Reader, read } = observeReader(function useDirectory() {
    return { directory: useQuestVersions(true, '1.0'), voices: useBattleVoiceCatalog() };
  });
  await act(async () => { view = create(createElement(Reader)); });
  const { directory, voices } = read();
  expect(directory.error).toEqual('Could not load the version list.');
  expect(voices.error).toEqual('Reopen to retry');
  expect(voices.catalog).toBeNull();
  expect(recordAppLog).toHaveBeenCalledTimes(2);
  await act(async () => directory.retry());
  expect(read().directory.versions).toEqual(versions);
  expect(read().directory.error).toBeNull();
  expect(loadLocalBattleVoiceCatalogAsync).toHaveBeenCalledTimes(1);
});

test('voice and Korean text failures follow the current locale without reloading until retry', async () => {
  jest.mocked(readReaderAsset).mockRejectedValueOnce(failure);
  jest.mocked(readKoreanReaderScope!).mockRejectedValueOnce(failure).mockResolvedValueOnce(['이름', {}]);
  const { Reader, read } = observeReader(function useLocales() {
    return {
      voice: useBundledVoiceAudioIds('character', 'ko-KR', true),
      korean: useKoreanReaderLocales('character', '1', true),
    };
  });
  await act(async () => { view = create(createElement(Reader)); });
  expect(read().voice.error).toBe('Voice audio unavailable.');
  expect(read().korean.error).toBe('Retry loading Korean text');
  expect(recordAppLog).toHaveBeenCalledTimes(2);
  mockLocale = 'zh';
  act(() => view.update(createElement(Reader)));
  expect(read().voice.error).toBe('配音暂不可用。');
  expect(read().korean.error).toBe('重新加载韩文文本');
  expect(readReaderAsset).toHaveBeenCalledTimes(1);
  expect(readKoreanReaderScope).toHaveBeenCalledTimes(1);
  await act(async () => read().korean.retry());
  expect(read().korean.data).toEqual(['이름', {}]);
  expect(read().korean.error).toBeUndefined();
});
