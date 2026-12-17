import { Redirect } from 'expo-router';
import { agentScreens, isDialogueAiDebug } from '../agent/story-agent-host';

export default function AiSettingsRoute() {
  if (!isDialogueAiDebug()) return <Redirect href="/settings" />;
  const Settings = agentScreens?.settings;
  return Settings ? <Settings /> : <Redirect href="/settings" />;
}
