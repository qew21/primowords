import { useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { useWindowDimensions, type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent, type ScrollViewInstance } from 'react-native';
import { useContinuousProgress } from './useReadingProgress';

/** ScrollView reader adapter. Explicit source jumps always own the viewport. */
export function useScrollReadingProgress(kind: 'quest', id: string, enabled: boolean, explicitTarget: boolean, language: string, scrollRef: RefObject<ScrollViewInstance | null>) {
  const progress = useContinuousProgress(kind, id);
  const { ready, account, beginReading, read } = progress;
  const { width, fontScale } = useWindowDimensions();
  const geometry = `${language}:${width}:${fontScale}`;
  const recordRef = useRef(progress.record);
  useLayoutEffect(() => { recordRef.current = progress.record; }, [progress.record]);
  const metrics = useRef({ height: 0, viewport: 0, offset: 0, manual: false, restored: '', contentKey: '' });
  const contentKey = `${kind}:${id}:${geometry}`;
  const identity = `${account}:${kind}:${id}:${geometry}`;
  const restore = useCallback(() => {
    const current = metrics.current;
    if (!ready || !enabled || current.contentKey !== contentKey || current.height <= 0 || current.viewport <= 0 || current.restored === identity) return;
    current.restored = identity;
    current.manual = false;
    if (explicitTarget) return;
    const maximum = Math.max(0, current.height - current.viewport);
    const saved = recordRef.current?.reader;
    const offset = saved?.geometry === geometry ? saved.offset ?? 0 : (saved?.fraction ?? 0) * maximum;
    current.offset = Math.min(maximum, offset);
    scrollRef.current?.scrollTo({ y: current.offset, animated: false });
    if (maximum <= 2 && !saved) {
      beginReading(0);
      read({ progress: 1, completed: true, reader: { offset: 0, fraction: 0, geometry } });
    }
  }, [beginReading, contentKey, enabled, explicitTarget, geometry, identity, read, ready, scrollRef]);
  useEffect(() => { restore(); }, [restore]);
  const onLayout = useCallback((event: LayoutChangeEvent) => {
    metrics.current.viewport = event.nativeEvent.layout.height;
    restore();
  }, [restore]);
  const onContentSizeChange = useCallback((_width: number, height: number) => {
    metrics.current.height = height;
    metrics.current.contentKey = enabled ? contentKey : '';
    restore();
  }, [contentKey, enabled, restore]);
  const onScrollBeginDrag = useCallback(() => {
    const current = metrics.current;
    if (!enabled || !ready) return;
    current.manual = true;
    beginReading(current.offset / Math.max(1, current.height - current.viewport));
  }, [beginReading, enabled, ready]);
  const onScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
    const current = metrics.current;
    current.offset = Math.max(0, contentOffset.y);
    current.height = contentSize.height;
    current.viewport = layoutMeasurement.height;
    if (!enabled || !current.manual) return;
    const maximum = Math.max(0, current.height - current.viewport);
    const fraction = maximum > 0 ? Math.min(1, current.offset / maximum) : 1;
    read({ progress: fraction, completed: current.offset >= maximum - 12, reader: { offset: current.offset, fraction, geometry } });
  }, [enabled, geometry, read]);
  const onScrollEnd = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    onScroll(event);
    if (metrics.current.manual) console.info('[reading-progress] scroll-end', { kind, id,
      offset: event.nativeEvent.contentOffset.y, contentHeight: event.nativeEvent.contentSize.height, viewportHeight: event.nativeEvent.layoutMeasurement.height });
  }, [id, kind, onScroll]);
  return { ...progress, onLayout, onContentSizeChange, onScrollBeginDrag, onScroll, onScrollEnd };
}
