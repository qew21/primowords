import { createContext, forwardRef, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Keyboard, Platform, ScrollView, TextInput, View, type ScrollViewProps, type TextInputProps, type ViewProps } from 'react-native';

// Measure the unpadded frame. A resized Activity or Dialog has already
// consumed some or all of the IME inset. Only subtract the remaining overlap.
export function keyboardOverlap(top: number, height: number, keyboardTop: number) {
  return Math.max(0, Math.min(height, Math.ceil(top + height - keyboardTop)));
}

export function KeyboardViewport({ children, ...props }: ViewProps) {
  const frame = useRef<View>(null);
  const [bottom, setBottom] = useState(0);
  const measurements = useRef({ sequence: 0 });
  const update = useCallback(() => {
    const request = ++measurements.current.sequence;
    if (Platform.OS === 'web') {
      const viewport = window.visualViewport;
      const target = document.activeElement;
      if (!viewport || !target?.matches('input,textarea')) return setBottom(0);
      const bounds = (frame.current as unknown as HTMLElement | null)?.getBoundingClientRect();
      if (bounds) setBottom(keyboardOverlap(bounds.top, bounds.height, viewport.height + viewport.offsetTop));
      return;
    }
    const keyboard = Keyboard.metrics();
    if (!keyboard?.height) return setBottom(0);
    frame.current?.measureInWindow((_x, y, _width, height) => {
      if (measurements.current.sequence === request) setBottom(keyboardOverlap(y, height, keyboard.screenY));
    });
  }, []);
  useEffect(() => {
    if (Platform.OS === 'web') {
      const viewport = window.visualViewport;
      viewport?.addEventListener('resize', update);
      viewport?.addEventListener('scroll', update);
      document.addEventListener('focusin', update);
      document.addEventListener('focusout', update);
      return () => {
        viewport?.removeEventListener('resize', update);
        viewport?.removeEventListener('scroll', update);
        document.removeEventListener('focusin', update);
        document.removeEventListener('focusout', update);
      };
    }
    // onLayout handles the initial frame, including an already-visible keyboard.
    const pending = measurements.current;
    const subscriptions = [Keyboard.addListener('keyboardDidShow', update), Keyboard.addListener('keyboardDidHide', update)];
    if (Platform.OS === 'ios') subscriptions.push(Keyboard.addListener('keyboardDidChangeFrame', update));
    return () => { pending.sequence++; subscriptions.forEach(sub => sub.remove()); };
  }, [update]);
  return <View ref={frame} collapsable={false} onLayout={update} style={{ flex: 1, minHeight: 0, paddingBottom: bottom }}>
    <View {...props}>{children}</View>
  </View>;
}

const Reveal = createContext<(() => void) | null>(null);

// Both catalog search fields sit below fixed controls, outside the list.
// Reclaim that space for the field and results while a soft keyboard is visible.
export function useSearchKeyboard() {
  const [open, setOpen] = useState(false);
  const active = useRef(false);
  useEffect(() => {
    if (Platform.OS === 'web') return;
    const show = Keyboard.addListener('keyboardDidShow', () => setOpen(active.current));
    const hide = Keyboard.addListener('keyboardDidHide', () => setOpen(false));
    return () => { show.remove(); hide.remove(); };
  }, []);
  return {
    open,
    onFocus: () => {
      active.current = true;
      if (Platform.OS !== 'web' && Keyboard.isVisible()) setOpen(true);
    },
    onBlur: () => { active.current = false; setOpen(false); },
  };
}

export function revealDelta(inputTop: number, inputHeight: number, top: number, height: number) {
  const gap = Math.min(12, Math.max(0, (height - inputHeight) / 2));
  if (inputTop < top + gap) return inputTop - top - gap;
  return Math.max(0, inputTop + inputHeight - (top + height - gap));
}

// Only the enclosing scroll view moves, including when switching inputs with
// the keyboard already open or editing a multiline field in a modal.
export const FormScrollView = forwardRef<ScrollView, ScrollViewProps>(function FormScrollView(props, ref) {
  const view = useRef<ScrollView | null>(null);
  const inner = useRef<View>(null!);
  const offset = useRef(0);
  const pending = useRef<number | null>(null);
  const assign = useCallback((node: ScrollView | null) => {
    view.current = node;
    if (typeof ref === 'function') ref(node);
    else if (ref) ref.current = node;
  }, [ref]);
  const reveal = useCallback(() => {
    if (pending.current !== null) cancelAnimationFrame(pending.current);
    pending.current = requestAnimationFrame(() => {
      pending.current = null;
      const scroll = view.current;
      if (!scroll) return;
      if (Platform.OS === 'web') {
        const input = document.activeElement;
        if (input?.matches('input,textarea') && (scroll as unknown as HTMLElement).contains(input)) {
          const container = scroll as unknown as HTMLElement;
          const field = input.getBoundingClientRect();
          const viewport = container.getBoundingClientRect();
          const delta = revealDelta(field.top, field.height, viewport.top, viewport.height);
          if (Math.abs(delta) >= 1) container.scrollTop += delta;
        }
        return;
      }
      const input = TextInput.State.currentlyFocusedInput();
      if (!input) return;
      // measureLayout fails for fields outside this scroll view (e.g. in a dialog).
      const content = inner.current;
      if (!content) return;
      input.measureLayout(content, (_x,y,_width,h) => {
        scroll.getNativeScrollRef()?.measureInWindow((_left,_top,_w,height) => {
          if (!height || !h || view.current !== scroll || input !== TextInput.State.currentlyFocusedInput()) return;
          const delta = revealDelta(y,h,offset.current,height);
          if (Math.abs(delta) >= 1) scroll.scrollTo({ y: Math.max(0, offset.current + delta), animated: false });
        });
      }, () => {});
    });
  }, []);
  useEffect(() => () => { if (pending.current !== null) cancelAnimationFrame(pending.current); }, []);
  return <Reveal.Provider value={reveal}>
    <ScrollView keyboardShouldPersistTaps="handled" {...props} ref={assign}
      // RN Web fires on-drag dismissal for programmatic scrolling too.
      keyboardDismissMode={Platform.OS === 'web' ? 'none' : props.keyboardDismissMode}
      innerViewRef={Platform.OS === 'web' ? undefined : inner} scrollEventThrottle={16}
      onScroll={event => { offset.current = event.nativeEvent.contentOffset.y; props.onScroll?.(event); }}
      onLayout={event => { props.onLayout?.(event); reveal(); }}
      onContentSizeChange={(w,h) => { props.onContentSizeChange?.(w,h); reveal(); }} />
  </Reveal.Provider>;
});

export const FormInput = forwardRef<TextInput, TextInputProps>(function FormInput(props, ref) {
  const reveal = useContext(Reveal);
  return <TextInput {...props} ref={ref}
    style={[props.style, props.multiline && { maxHeight: 120, textAlignVertical: 'top' }]}
    onFocus={event => { props.onFocus?.(event); reveal?.(); }}
    onContentSizeChange={event => { props.onContentSizeChange?.(event); reveal?.(); }} />;
});
