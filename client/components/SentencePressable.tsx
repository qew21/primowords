import { useRef } from 'react';
import { Pressable, type PressableProps } from 'react-native';

// On touch screens the browser can send a compatibility click to a sheet
// opened under the finger. Cancel only the release of the current long press.
export function SentencePressable({ onLongPress, ...props }: PressableProps) {
  const held = useRef(false);
  return <Pressable delayLongPress={350} {...props}
    onTouchStart={() => { held.current = false; }}
    onLongPress={onLongPress && (event => { held.current = true; onLongPress(event); })}
    onTouchEnd={event => { if (held.current) event.preventDefault(); }}
  />;
}
