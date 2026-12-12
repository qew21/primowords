import { Redirect } from 'expo-router';
import { agentScreens, isDialogueAiDebug } from '../agent/story-agent-host';

export default function StoryCompanionRoute() {
  if (!isDialogueAiDebug()) return <Redirect href="/quests" />;
  const Chat = agentScreens?.chat;
  return Chat ? <Chat /> : <Redirect href="/quests" />;
}
