import type { ComponentType, ReactNode } from 'react';
import type { ReaderLanguageMode } from '../lib/reader-language';
import type { QuestDetail } from '../types/genshin';
import type { SelectedExample } from '../types/anki';

export type FollowTarget = { audioTarget?: SelectedExample['audioTarget']; onStart?: () => void };
export type FollowPanel = { open?: () => void; view?: ReactNode; hideModal?: boolean; back: () => void };
export type ReadingPracticeProps = {
  children: ReactNode;
  heading: ReactNode;
  account: string | null;
  language: ReaderLanguageMode;
  fontSize: number;
  quest: QuestDetail;
  english: boolean;
  aiEnabled: boolean;
  onStart: () => void;
};
export type StoryAgentScreens = {
  chat: ComponentType;
  settings: ComponentType;
  practice?: { Session: ComponentType<ReadingPracticeProps>; Entry: ComponentType };
};
