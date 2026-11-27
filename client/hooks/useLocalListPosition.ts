import { createElement, useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { View, type FlatListInstance, type FlatListProps, type NativeScrollEvent, type NativeSyntheticEvent, type NativeTouchEvent } from 'react-native';
import type { ViewToken } from '@react-native/virtualized-lists';
import { useFocusEffect } from 'expo-router';
import { readLocalListPosition, writeLocalListPosition, type LocalListPosition } from '../lib/local-list-position';

type CellProps<T> = React.ComponentProps<NonNullable<FlatListProps<T>['CellRendererComponent']>>;
type ScrollHandler = (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
type TouchHandler = (event: NativeSyntheticEvent<NativeTouchEvent>) => void;
type ViewabilityHandler = (info: { viewableItems: ViewToken[]; changed: ViewToken[] }) => void;

const EARLIER_BATCH_SIZE = 6;
const EARLIER_LOAD_IDLE_MS = 180;

export function useLocalListPosition<T>(
  listId: string,
  enabled: boolean,
  data: readonly T[],
  getItemKey: (item: T) => string,
  pageSize: number,
) {
  const listRef = useRef<FlatListInstance | null>(null);
  const [positionError, setPositionError] = useState<string | null>(null);
  const [restore, setRestore] = useState<{ id: number; listId: string; position: LocalListPosition | null } | null>(null);
  const [startOverride, setStartOverride] = useState<number | null>(null);
  const saved = enabled && restore?.listId === listId ? restore.position : null;
  const start = useMemo(() => {
    if (startOverride !== null && saved) return Math.min(startOverride, data.length);
    if (!saved) return 0;
    const index = data.findIndex(item => getItemKey(item) === saved.itemKey);
    return index >= 0 ? index : Math.min(saved.index, Math.max(0, data.length - 1));
  }, [data, getItemKey, saved, startOverride]);
  const items = useMemo(() => start === 0 ? data : data.slice(start), [data, start]);
  const config = useRef({ enabled, listId, items, start, getItemKey, pageSize });
  const cells = useRef(new Map<string, { y: number; height: number }>());
  const visibleAnchor = useRef<{ key: string; index: number } | null>(null);
  const offset = useRef(0);
  const hasGesture = useRef(false);
  const canLoadEarlier = useRef(false);
  const touchStartY = useRef<number | null>(null);
  const earlierTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingInset = useRef<{ key: string; inset: number } | null>(null);
  const contentHeight = useRef(0);
  const viewportHeight = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const writes = useRef(Promise.resolve());
  const lastQueued = useRef<string | null>(null);
  const sequence = useRef(0);

  const flushPosition = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    const current = config.current;
    const anchor = visibleAnchor.current;
    if (!current.enabled || !hasGesture.current || !anchor) return;
    const { key, index: indexInWindow } = anchor;
    const frame = cells.current.get(key);
    const item = current.items[indexInWindow];
    if (!frame || item === undefined || current.getItemKey(item) !== key) return;
    const index = current.start + indexInWindow;
    const position: LocalListPosition = {
      index, itemKey: key, page: Math.floor(index / current.pageSize) + 1,
      inset: Math.min(frame.height, Math.max(0, offset.current - frame.y)),
    };
    const signature = JSON.stringify([current.listId, position]);
    if (lastQueued.current === signature) return;
    lastQueued.current = signature;
    writes.current = writes.current.then(async () => {
      try {
        await writeLocalListPosition(current.listId, position);
        if (config.current.listId === current.listId) setPositionError(null);
      } catch (error) {
        if (lastQueued.current === signature) lastQueued.current = null;
        if (config.current.listId === current.listId) {
          setPositionError(error instanceof Error ? error.message : '本机列表位置保存失败，请继续浏览后重试。');
        }
      }
    });
  }, []);

  useLayoutEffect(() => {
    config.current = { enabled, listId, items, start, getItemKey, pageSize };
  }, [enabled, listId, items, start, getItemKey, pageSize]);

  const cancelEarlierLoad = useCallback(() => {
    if (earlierTimer.current !== null) clearTimeout(earlierTimer.current);
    earlierTimer.current = null;
  }, []);

  useFocusEffect(useCallback(() => () => {
    cancelEarlierLoad();
    flushPosition();
  }, [cancelEarlierLoad, flushPosition]));

  const readPosition = useCallback(async () => {
    flushPosition();
    await writes.current;
    try {
      const position = await readLocalListPosition(listId);
      setPositionError(null);
      return position;
    } catch (error) {
      setPositionError(error instanceof Error ? error.message : '本机列表位置读取失败，请继续浏览后重试。');
      return null;
    }
  }, [flushPosition, listId]);

  const restorePosition = useCallback((position: LocalListPosition | null) => {
    flushPosition();
    cancelEarlierLoad();
    hasGesture.current = false;
    canLoadEarlier.current = false;
    touchStartY.current = null;
    visibleAnchor.current = null;
    cells.current.clear();
    offset.current = contentHeight.current = viewportHeight.current = 0;
    pendingInset.current = position?.inset
      ? { key: position.itemKey, inset: position.inset }
      : null;
    setStartOverride(null);
    setRestore({ id: ++sequence.current, listId, position });
  }, [cancelEarlierLoad, flushPosition, listId]);

  const applyInset = useCallback(() => {
    const pending = pendingInset.current;
    if (!pending || viewportHeight.current <= 0 || contentHeight.current <= 0 || !listRef.current) return;
    const first = config.current.items[0];
    if (!first || config.current.getItemKey(first) !== pending.key) return;
    const frame = cells.current.get(pending.key);
    if (!frame) return;
    const target = frame.y + Math.min(pending.inset, Math.max(0, frame.height - 1));
    if (target > contentHeight.current - viewportHeight.current) return;
    pendingInset.current = null;
    listRef.current.scrollToOffset({ offset: target, animated: false });
  }, []);

  const CellRendererComponent = useMemo(() => function PositionCell(props: CellProps<T>) {
    const { children, item, onLayout, onFocusCapture, style } = props;
    const key = config.current.getItemKey(item);
    useLayoutEffect(() => () => { cells.current.delete(key); }, [key]);
    return createElement(View, {
      style,
      ...{ onFocusCapture },
      onLayout: event => {
        const { y, height } = event.nativeEvent.layout;
        cells.current.set(key, { y, height });
        onLayout?.(event);
        applyInset();
      },
    }, children);
  }, [applyInset]);

  const onViewableItemsChanged = useCallback<ViewabilityHandler>(({ viewableItems }) => {
    const first = viewableItems.find(item => item.isViewable && item.index !== null);
    visibleAnchor.current = first && first.index !== null ? { key: first.key, index: first.index } : null;
  }, []);

  const scheduleEarlierLoad = useCallback(() => {
    cancelEarlierLoad();
    const { enabled, start } = config.current;
    if (!canLoadEarlier.current || !enabled || start === 0 || offset.current > 1) return;
    earlierTimer.current = setTimeout(() => {
      earlierTimer.current = null;
      // Keep the prepend within the initially rendered cells so the native
      // anchor is shifted by real cell heights, not a virtual spacer estimate.
      canLoadEarlier.current = false;
      pendingInset.current = null;
      setStartOverride(Math.max(0, start - EARLIER_BATCH_SIZE));
    }, EARLIER_LOAD_IDLE_MS);
  }, [cancelEarlierLoad]);

  const onScroll = useCallback<ScrollHandler>(({ nativeEvent }) => {
    offset.current = Math.max(0, nativeEvent.contentOffset.y);
    if (earlierTimer.current !== null) scheduleEarlierLoad();
    if (!config.current.enabled || !hasGesture.current) return;
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = setTimeout(flushPosition, 400);
  }, [flushPosition, scheduleEarlierLoad]);

  const onScrollBeginDrag = useCallback(() => {
    cancelEarlierLoad();
    hasGesture.current = true;
    canLoadEarlier.current = true;
    touchStartY.current = null;
    pendingInset.current = null;
  }, [cancelEarlierLoad]);

  const onScrollStop = useCallback<ScrollHandler>(event => {
    onScroll(event);
    scheduleEarlierLoad();
  }, [onScroll, scheduleEarlierLoad]);

  // A short restored window may fit entirely, so native won't begin a scroll.
  const onTouchStart = useCallback<TouchHandler>(({ nativeEvent }) => {
    cancelEarlierLoad();
    touchStartY.current = nativeEvent.touches.length === 1 ? nativeEvent.pageY : null;
    canLoadEarlier.current = false;
  }, [cancelEarlierLoad]);

  const onTouchEnd = useCallback<TouchHandler>(({ nativeEvent }) => {
    const initialY = touchStartY.current;
    touchStartY.current = null;
    if (initialY === null || nativeEvent.pageY - initialY < 20 || canLoadEarlier.current) return;
    if (offset.current > 1) return;
    canLoadEarlier.current = true;
    scheduleEarlierLoad();
  }, [scheduleEarlierLoad]);

  return {
    listRef, positionError, readPosition, restorePosition, items,
    hasEarlierItems: start > 0,
    listKey: `${listId}:${restore?.listId === listId ? restore.id : 0}`,
    CellRendererComponent, onViewableItemsChanged, onScroll, onScrollBeginDrag, onScrollStop,
    onMomentumScrollBegin: cancelEarlierLoad,
    onTouchStart, onTouchEnd,
    onLayout: (event: Parameters<NonNullable<FlatListProps<T>['onLayout']>>[0]) => {
      viewportHeight.current = event.nativeEvent.layout.height;
      applyInset();
    },
    onContentSizeChange: (_width: number, height: number) => {
      contentHeight.current = height;
      applyInset();
    },
  };
}

export const localListViewabilityConfig = { viewAreaCoveragePercentThreshold: 0.1 };
export const localListMaintainPosition = { minIndexForVisible: 0 };
