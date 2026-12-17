import { useRouter } from 'expo-router';
import { agentScreens, isDialogueAiDebug } from '../agent/story-agent-host';
import { useAiStatus } from '../agent/useAiStatus';
import { ReadingPractice } from '../reading/ReadingPractice';
import type { PracticeView, ToolLink } from './types';

const available = isDialogueAiDebug();
export const extraScreens = available ? ['story-companion', 'ai-settings'] : [];
export const Practice: PracticeView = agentScreens?.practice ?? ReadingPractice;
export function useReaderTool(): ToolLink | undefined {
  const router = useRouter();
  const status = useAiStatus(available);
  return status === 'enabled' ? { title: 'AI', open: () => router.push('/story-companion') } : undefined;
}
export function useSettingsTool(english: boolean): ToolLink | undefined {
  const router = useRouter();
  const status = useAiStatus(available);
  if (!available) return undefined;
  return {
    title: 'AI', open: () => router.push('/ai-settings'),
    detail: status === 'loading' ? undefined
      : status === 'error' ? (english ? 'Check settings' : '检查设置')
        : status === 'enabled' ? (english ? 'On' : '已开启') : (english ? 'Off' : '已关闭'),
  };
}
