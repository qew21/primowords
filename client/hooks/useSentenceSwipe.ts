import { useRef, useState } from 'react';
import { Animated, Platform, type GestureResponderEvent } from 'react-native';

type Touch = { x: number; y: number; time: number; horizontal: boolean };
const SLOP = 12;
const SWIPE_DISTANCE = 48;

// Track the original touch, even when a tappable word initially owns the
// responder. A vertical scroll or second finger cancels the entire gesture.
export function useSentenceSwipe(enabled: boolean, move: (direction: 'previous' | 'next') => void) {
  const touch = useRef<Touch | null>(null);
  const dragged = useRef(false);
  const [translateX] = useState(() => new Animated.Value(0));

  const cancel = () => {
    if (touch.current?.horizontal) {
      Animated.timing(translateX, { toValue: 0, duration: 140, useNativeDriver: Platform.OS !== 'web' }).start();
    }
    touch.current = null;
  };
  const onTouchStart = ({ timeStamp, nativeEvent: { touches } }: GestureResponderEvent) => {
    if (touches.length !== 1) {
      dragged.current = true;
      cancel();
      return;
    }
    translateX.setValue(0);
    dragged.current = false;
    touch.current = { x: touches[0].pageX, y: touches[0].pageY, time: timeStamp, horizontal: false };
  };
  const onTouchMove = ({ nativeEvent: { touches } }: GestureResponderEvent) => {
    const start = touch.current;
    if (!start) return;
    if (touches.length !== 1) return cancel();
    const dx = touches[0].pageX - start.x;
    const dy = touches[0].pageY - start.y;
    if (!start.horizontal && Math.max(Math.abs(dx), Math.abs(dy)) < SLOP) return;
    dragged.current = true;
    if (Math.abs(dx) <= Math.abs(dy) * 1.5) return cancel();
    start.horizontal = true;
    translateX.setValue(Math.max(-80, Math.min(80, dx * 0.65)));
  };
  const onTouchEnd = ({ nativeEvent: { changedTouches, touches } }: GestureResponderEvent) => {
    const start = touch.current;
    cancel();
    if (!start?.horizontal || touches.length || changedTouches.length !== 1) return;
    const dx = changedTouches[0].pageX - start.x;
    const dy = changedTouches[0].pageY - start.y;
    if (Math.abs(dx) >= SWIPE_DISTANCE && Math.abs(dx) > Math.abs(dy) * 1.5) {
      move(dx < 0 ? 'next' : 'previous');
    }
  };
  function wordHandlers(select: () => void) {
    const onPress = () => { if (!dragged.current) select(); };
    if (!enabled || Platform.OS !== 'web') return { onPress };
    // Browsers can consume the next synthetic click to stop a scroll, even
    // on a short line. Recognize the tap before its touchend bubbles to the
    // sentence, and cancel the synthetic click so a word toggles only once.
    return {
      onPress,
      onTouchEnd(event: GestureResponderEvent) {
        const start = touch.current;
        const { changedTouches, touches } = event.nativeEvent;
        if (!start || dragged.current || touches.length || changedTouches.length !== 1) return;
        const end = changedTouches[0];
        if (Math.hypot(end.pageX - start.x, end.pageY - start.y) >= SLOP || event.timeStamp - start.time >= 500) return;
        event.preventDefault();
        select();
      },
    };
  }
  return {
    wordHandlers,
    handlers: enabled ? { onTouchStart, onTouchMove, onTouchEnd, onTouchCancel: cancel } : undefined,
    style: enabled ? { transform: [{ translateX }] } : undefined,
  };
}
