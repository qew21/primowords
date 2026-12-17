import type { ComponentType, ReactNode } from 'react';
import type { PracticeSessionProps } from '../extensions/types';
import type { SelectedExample } from '../types/anki';

export type FollowTarget = { audioTarget?: SelectedExample['audioTarget']; onStart?: () => void };
export type FollowPanel = { open?: () => void; view?: ReactNode; hideModal?: boolean; back: () => void };
export type ReadingPracticeProps = PracticeSessionProps;
export type StoryAgentScreens = {
  chat: ComponentType;
  settings: ComponentType;
  practice?: { Session: ComponentType<ReadingPracticeProps>; Entry: ComponentType };
};
