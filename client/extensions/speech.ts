import type { ReactNode } from 'react';
import type { SelectedExample } from '../types/anki';

export type FollowTarget = { audioTarget?: SelectedExample['audioTarget']; onStart?: () => void };
type FollowPanel = { open?: () => void; view?: ReactNode; hideModal?: boolean; back: () => void };
export function useFollowPanel(_line: string, _target: FollowTarget | undefined, close: () => void, _stop: () => void): FollowPanel {
  return { back: close };
}
