import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { getReadingExamples, getReadingUserId, readingLocation, setPreferredReadingExample, type ReadingExample } from '../reading-library';
import { StudyReadingExamples } from '../../components/StudyReadingExamples';

const mockPush = jest.fn();
const mockStopAudio = jest.fn();
const mockListeners = new Set<() => void>();
jest.mock('react-native', () => ({
  Platform: { OS: 'web' }, View: 'View', Text: 'Text', Pressable: 'Pressable', StyleSheet: { create: (styles: unknown) => styles },
}));
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush }) }));
jest.mock('@expo/vector-icons/Ionicons', () => 'Icon');
jest.mock('../../components/AppThemeProvider', () => ({ useAppTheme: () => ({ colors: {} }), useThemeStyles: () => ({}) }));
jest.mock('../reading-library', () => ({
  getReadingExamples: jest.fn(), getReadingUserId: jest.fn(), setPreferredReadingExample: jest.fn(), readingLocation: jest.fn(),
  subscribeReadingLibrary: (listener: () => void) => {
    mockListeners.add(listener);
    return () => mockListeners.delete(listener);
  },
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
function line(index: number, saved = false, preferred = false): ReadingExample {
  return {
    id: 'line-' + index, materialId: 'book', chapterId: 'intro', paragraphIndex: index, revision: 'one',
    title: '旅行日记', chapterTitle: '第' + index + '章', word: 'map',
    en: `Draw a map of city ${index}.`, zh: '请画一张地图。', saved, preferred,
  };
}

let screen: ReactTestRenderer;
async function render(word: string | null = 'map', focused = true) {
  await act(async () => {
    const element = createElement(StudyReadingExamples, {
      key: word, word, focused, onOpenSource: mockStopAudio, children: createElement('Text', null, '游戏原句'),
    });
    if (screen) screen.update(element);
    else screen = create(element);
  });
}
function allText() {
  return screen.root.findAll(node => node.type === 'Text')
    .flatMap(node => node.children.filter(child => typeof child === 'string')).join('');
}
async function press(label: string) {
  const button = screen.root.findByProps({ accessibilityLabel: label });
  await act(async () => button.props.onPress());
}

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(getReadingUserId).mockResolvedValue('reader-1');
});
afterEach(() => {
  act(() => screen?.unmount());
  expect(mockListeners.size).toBe(0);
  screen = undefined!;
});

test('skips phrases and unfocused cards and leaves the original alone when no source matches', async () => {
  jest.mocked(getReadingExamples).mockResolvedValue([]);
  await render(null);
  await render('e.g.');
  await render('map', false);
  expect(getReadingUserId).not.toHaveBeenCalled();
  await render();
  expect(getReadingExamples).toHaveBeenCalledWith('reader-1', 'map');
  expect(allText()).toBe('游戏原句');
});

test('shows the pinned excerpt above the original and pushes its precise location, then refreshes on return', async () => {
  const preferred = line(2, true, true);
  const location = { pathname: '/reading' as const, params: { materialId: 'book', chapterId: 'intro', paragraphIndex: '2', revision: 'one' } };
  jest.mocked(readingLocation).mockReturnValue(location);
  jest.mocked(getReadingExamples).mockResolvedValue([line(1), preferred]);
  await render();
  expect(allText()).toMatch(/我的主例句.*请画一张地图.*游戏原句.*阅读出处/);
  expect(allText()).not.toContain('第1章');
  await press('查看原文，旅行日记 · 第2章');
  expect(readingLocation).toHaveBeenCalledWith(preferred);
  expect(mockPush).toHaveBeenCalledWith(location);
  expect(mockStopAudio.mock.invocationCallOrder[0]).toBeLessThan(mockPush.mock.invocationCallOrder[0]);
  await render('map', false);
  expect(mockListeners.size).toBe(0);
  jest.mocked(getReadingExamples).mockResolvedValue([line(2, true)]);
  await render();
  expect(allText()).not.toContain('我的主例句');
  expect(allText()).toContain('游戏原句');
});

test('expands the first page, pins a material match, then unpins while preserving the saved excerpt', async () => {
  const original = line(2);
  const preferred = line(2, true, true);
  jest.mocked(getReadingExamples).mockResolvedValue([line(1, true), original, line(3), line(4)]);
  await render();
  const button = screen.root.find(node => node.props.accessibilityState?.expanded === false);
  await act(async () => button.props.onPress());
  expect(allText()).toContain('我的摘录');
  expect(allText()).toContain('第3章');
  expect(allText()).not.toContain('第4章');
  jest.mocked(getReadingExamples).mockResolvedValue([preferred, line(1, true)]);
  await press('设为主例句，旅行日记 · 第2章');
  expect(setPreferredReadingExample).toHaveBeenCalledWith('reader-1', original, true);
  expect(allText()).toMatch(/我的主例句.*第2章.*游戏原句/);
  jest.mocked(getReadingExamples).mockResolvedValue([line(2, true), line(1, true)]);
  await press('取消主例句，旅行日记 · 第2章');
  expect(setPreferredReadingExample).toHaveBeenCalledWith('reader-1', preferred, false);
  expect(allText()).toMatch(/游戏原句.*我的摘录.*第2章/);
  expect(allText()).not.toContain('我的主例句');
});

test('keeps the original usable on read and write failures and updates the card on library changes', async () => {
  jest.mocked(getReadingExamples).mockRejectedValueOnce(new Error('读取失败')).mockResolvedValue([line(1, true, true)]);
  await render();
  expect(allText()).toContain('游戏原句读取失败');
  const retry = screen.root.find(node => node.props.accessibilityRole === 'button');
  await act(async () => retry.props.onPress());
  jest.mocked(setPreferredReadingExample).mockRejectedValueOnce(new Error('存储空间不足'));
  await press('取消主例句，旅行日记 · 第1章');
  expect(allText()).toMatch(/我的主例句.*存储空间不足.*游戏原句/);
  jest.mocked(getReadingExamples).mockResolvedValue([]);
  await act(async () => mockListeners.forEach(listener => listener()));
  expect(allText()).toBe('游戏原句');
});

test('ignores a late result after advancing to another card', async () => {
  let finish!: (lines: ReadingExample[]) => void;
  jest.mocked(getReadingExamples).mockReturnValueOnce(new Promise(resolve => { finish = resolve; })).mockResolvedValue([]);
  await render();
  await render('wind');
  await act(async () => finish([line(1, true, true)]));
  expect(allText()).toBe('游戏原句');
});

test('a long paragraph previews its match and keeps the translation with the full text', async () => {
  const en = 'Start. ' + 'We went for a walk. '.repeat(300) + 'Check the map. ' + 'Try again. '.repeat(100) + 'End.';
  jest.mocked(getReadingExamples).mockResolvedValue([{ ...line(1, true, true), en }]);
  await render();
  expect(allText()).toContain('Check the');
  expect(allText()).toContain('map');
  expect(allText()).not.toMatch(/Start\.|End\.|请画一张地图/);
  await press('完整段落');
  expect(allText()).toMatch(/Start\..*End\..*请画一张地图/);
});
