import { createElement, useEffect } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { useMasteryUndo } from '../useMasteryUndo';

let mockStateChange: (state: string) => void;
jest.mock('react-native', () => ({
  AppState: { addEventListener: (_: string, callback: typeof mockStateChange) => {
    mockStateChange = callback;
    return { remove: jest.fn() };
  } },
}), { virtual: true });
jest.mock('expo-router', () => ({
  useFocusEffect: (callback: () => () => void) => jest.requireActual('react').useEffect(callback, [callback]),
}), { virtual: true });
jest.mock('../../lib/app-logger', () => ({ recordAppLog: jest.fn() }));

let actions: ReturnType<typeof useMasteryUndo>;
let view: ReactTestRenderer;
function Harness({ onChange }: { onChange: (current: typeof actions) => void }) {
  const current = useMasteryUndo(false);
  useEffect(() => onChange(current), [current, onChange]);
  return null;
}
const offer = (word = 'ability') => ({
  word, receipt: {
    deadline: Date.now() + 5000,
    undo: jest.fn(async () => undefined),
    finish: jest.fn(async () => true),
  },
  restore: jest.fn(async () => undefined),
  confirmed: jest.fn(async () => undefined),
});

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  jest.useFakeTimers();
  act(() => { view = create(createElement(Harness, { onChange: current => { actions = current; } })); });
});
afterEach(() => {
  act(() => view.unmount());
  jest.useRealTimers();
});

test('only the newest mark can be undone, earlier timers cannot consume it', async () => {
  const first = offer();
  act(() => actions.offer(first));
  act(() => { jest.advanceTimersByTime(3000); });
  const next = offer('abstract');
  act(() => actions.offer(next));
  expect(first.confirmed).toHaveBeenCalledTimes(1);
  act(() => { jest.advanceTimersByTime(3000); });
  expect(actions.word).toBe('abstract');
  await act(async () => { await Promise.all([actions.undo(), actions.undo()]); });
  expect(next.receipt.undo).toHaveBeenCalledTimes(1);
  expect(next.restore).toHaveBeenCalledTimes(1);
  expect(actions.word).toBeNull();
  act(() => { jest.runAllTimers(); });
  expect(next.confirmed).not.toHaveBeenCalled();
});

test.each(['timeout', 'background', 'unmount'])('%s finalizes once', async mode => {
  const pending = offer();
  act(() => actions.offer(pending));
  act(() => {
    if (mode === 'unmount') view.unmount();
    else if (mode === 'background') mockStateChange('background');
    else jest.advanceTimersByTime(5000);
  });
  act(() => { jest.runAllTimers(); });
  expect(pending.receipt.finish).toHaveBeenCalledTimes(1);
  expect(pending.confirmed).toHaveBeenCalledTimes(1);
  expect(pending.restore).not.toHaveBeenCalled();
});

test('a delayed timer does not allow an expired tap to revert a rating', async () => {
  const pending = offer();
  act(() => actions.offer(pending));
  jest.setSystemTime(pending.receipt.deadline);
  await act(async () => actions.undo());
  expect(pending.receipt.undo).not.toHaveBeenCalled();
  expect(pending.receipt.finish).toHaveBeenCalledTimes(1);
  expect(pending.confirmed).toHaveBeenCalledTimes(1);
});

test('failed undo keeps the original deadline and offers retry without a false restore', async () => {
  const pending = offer();
  pending.receipt.undo.mockRejectedValueOnce(new Error('busy'));
  act(() => actions.offer(pending));
  await act(async () => actions.undo());
  expect(actions.word).toBe('ability');
  expect(actions.error).toContain('撤销失败');
  expect(pending.restore).not.toHaveBeenCalled();
  await act(async () => actions.undo());
  expect(pending.restore).toHaveBeenCalledTimes(1);
  expect(actions.error).toBe('');
});
