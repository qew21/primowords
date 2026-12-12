import { publicClientConfig } from '../lib/public-client-config';
import { ReadingPractice } from './ReadingPractice.web';
import BrowserAiSettings from './BrowserAiSettings';
import { DebugStoryCompanion } from './DebugStoryCompanion.web';
import type { FollowPanel, FollowTarget, StoryAgentScreens } from './story-agent-types';

export type { FollowPanel, FollowTarget, StoryAgentScreens } from './story-agent-types';

export const agentScreens: StoryAgentScreens = { chat: DebugStoryCompanion, settings: BrowserAiSettings, practice: ReadingPractice };

export function isDialogueAiDebug() {
  return publicClientConfig.localMode;
}

export function useAgentFollowPanel(
  _line: string,
  _target: FollowTarget | undefined,
  close: () => void,
  _stop: () => void,
): FollowPanel {
  void _stop;
  return { back: close };
}
