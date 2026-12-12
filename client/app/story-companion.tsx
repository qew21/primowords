import { useAiStatus } from '../agent/useAiStatus';
import { Redirect } from 'expo-router';
import { agentScreens, isDialogueAiDebug } from '../agent/story-agent-host';

export default function StoryCompanionRoute() {
  const available = isDialogueAiDebug();
  const status = useAiStatus(available);
  if (!available) return <Redirect href="/quests" />;
  if (status === 'loading') return null;
  if (status !== 'enabled') return <Redirect href="/ai-settings" />;
  const Chat = agentScreens?.chat;
  return Chat ? <Chat /> : <Redirect href="/quests" />;
}
