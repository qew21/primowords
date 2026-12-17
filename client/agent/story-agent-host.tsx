import type { FollowPanel, FollowTarget } from './story-agent-types';
import type { StoryAgentScreens } from './story-agent-types';

export type { FollowPanel, FollowTarget, StoryAgentScreens } from './story-agent-types';

export const agentScreens: StoryAgentScreens | null = null;

// Native hosts replace this module only in their Agent debug build. The Web
// preview has its own .web implementation and normal native builds stay off.
export function isDialogueAiDebug() {
  return false;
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
