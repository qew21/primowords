import { runStoryTurn as runTurn } from './story-agent';
import { browserStoryAgent } from './browser-agent';
import { dialogueAiProvider, requestDialogueAi, type DialogueAiSettings } from './browser-debug-dialogue-ai.web';

export { createFailedStoryTurn, createPendingStoryTurn, formatStoryTurnCacheStatus, formatStoryTurnUsage, isStoryTurnComplete, storyTurnDiagnostics } from './story-agent';
export type { StoryAccess, StoryAnchor, StoryScope, StorySource, StoryToolTrace, StoryTurn, StoryTurnUsage } from './story-agent';

type TurnOptions = Omit<Parameters<typeof runTurn>[0], 'model' | 'provider'> & { settings: DialogueAiSettings };

export function runStoryTurn({ settings, ...options }: TurnOptions) {
  return runTurn({ ...options, model: settings.model, provider: dialogueAiProvider(settings) }, {
    ...browserStoryAgent,
    requestModel: (body, signal) => requestDialogueAi(settings, body, signal),
  });
}
