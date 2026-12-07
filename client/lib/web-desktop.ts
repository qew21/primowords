import { useSyncExternalStore } from 'react';
import { Platform, useWindowDimensions } from 'react-native';

export const desktopActions = {
  flip: { label: '翻面', en: 'Flip card', keys: ['Space', 'Enter'] },
  previous: { label: '上一张', en: 'Previous card', keys: ['ArrowLeft'] },
  next: { label: '下一张', en: 'Next card', keys: ['ArrowRight'] },
  again: { label: '重来', en: 'Again', keys: ['1'] },
  hard: { label: '困难', en: 'Hard', keys: ['2'] },
  good: { label: '良好', en: 'Good', keys: ['3'] },
  easy: { label: '简单', en: 'Easy', keys: ['4'] },
  study: { label: '前往学习', en: 'Go to study', keys: ['Shift+S'] },
  quests: { label: '前往游戏', en: 'Go to game', keys: ['Shift+G'] },
  stats: { label: '前往数据', en: 'Go to statistics', keys: ['Shift+D'] },
  settings: { label: '前往我的', en: 'Go to account', keys: ['Shift+M'] },
  play: { label: '播放或暂停任务语音', en: 'Play or pause task audio', keys: ['Shift+P'] },
  sidebar: { label: '显示或隐藏阅读侧栏', en: 'Toggle reader sidebar', keys: ['Shift+B'] },
} as const;

export type DesktopAction = keyof typeof desktopActions;
type Bindings = Partial<Record<DesktopAction, string | null>>;
const defaults = { sidebar: true, readerTitle: true, navigation: true, notes: true, preview: 'definition' as 'definition' | 'notes', bindings: {} as Bindings };
const storageKey = 'primowords.web-desktop.v1';
const listeners = new Set<() => void>();
let cachedRaw: string | null | undefined;
let cached = defaults;

export function readWebDesktopPreferences() {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return defaults;
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (raw === cachedRaw) return cached;
    const value = raw ? JSON.parse(raw) : null;
    const bindings: Bindings = {};
    for (const action of Object.keys(desktopActions) as DesktopAction[]) {
      const key = value?.bindings?.[action];
      if (key === null || (typeof key === 'string' && validDesktopBinding(action, key))) bindings[action] = key;
    }
    cachedRaw = raw;
    cached = {
      sidebar: value?.sidebar !== false,
      readerTitle: value?.readerTitle !== false,
      navigation: value?.navigation !== false,
      notes: value?.notes !== false,
      preview: value?.preview === 'notes' ? 'notes' : 'definition',
      bindings,
    };
  } catch {
    return cached;
  }
  return cached;
}

export function updateWebDesktopPreferences(change: Partial<typeof defaults>) {
  const next = { ...readWebDesktopPreferences(), ...change };
  const raw = JSON.stringify(next);
  window.localStorage.setItem(storageKey, raw);
  cachedRaw = raw;
  cached = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return () => {};
  listeners.add(listener);
  const changed = (event: StorageEvent) => {
    if (event.key === storageKey || event.key === null) listener();
  };
  window.addEventListener('storage', changed);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', changed);
  };
}

export function useWebDesktopPreferences() {
  return useSyncExternalStore(subscribe, readWebDesktopPreferences, () => defaults);
}

export function useDesktopWeb() {
  const { width } = useWindowDimensions();
  return Platform.OS === 'web' && width >= 1200
    && (typeof window === 'undefined' || window.matchMedia('(hover: hover) and (pointer: fine)').matches);
}

export function desktopBinding(action: DesktopAction, bindings: Bindings): readonly string[] {
  const value = bindings[action];
  return value === undefined ? desktopActions[action].keys : value === null ? [] : [value];
}

export function validDesktopBinding(action: DesktopAction, key: string) {
  const scoped = ['flip', 'previous', 'next', 'again', 'hard', 'good', 'easy'].includes(action);
  return scoped
    ? /^(?:[A-Z0-9]|Space|Enter|ArrowLeft|ArrowRight|ArrowUp|ArrowDown|Shift\+[A-Z])$/.test(key)
    : /^Shift\+[A-Z]$/.test(key);
}

export function desktopKey(event: KeyboardEvent) {
  if (event.ctrlKey || event.altKey || event.metaKey || event.repeat || event.isComposing || event.keyCode === 229) return null;
  const key = event.key === ' ' ? 'Space' : /^[a-z]$/i.test(event.key) ? event.key.toUpperCase() : event.key;
  return event.shiftKey ? `Shift+${key}` : key;
}

export function desktopShortcut<Action extends DesktopAction>(event: KeyboardEvent, actions: readonly Action[]) {
  if (event.defaultPrevented || document.querySelector('[aria-modal="true"], dialog[open]')) return null;
  const target = event.target;
  if (target instanceof HTMLElement && (target.isContentEditable
    || target.closest('input, textarea, select, button, a[href], [role="button"], [role="textbox"], [data-shortcut-editor]'))) return null;
  const key = desktopKey(event);
  const { bindings } = readWebDesktopPreferences();
  return key ? actions.find(action => desktopBinding(action, bindings).includes(key)) ?? null : null;
}
