import type { ComponentType } from 'react';
import type { PracticeProps } from '../reading/ReadingPractice';

export type PracticeSessionProps = PracticeProps & {
  account: string | null;
  discussionEnabled: boolean;
  onStart: () => void;
};
export type PracticeView = { Session: ComponentType<PracticeSessionProps>; Entry: ComponentType };
export type ToolLink = { title: string; open: () => void; detail?: string };
