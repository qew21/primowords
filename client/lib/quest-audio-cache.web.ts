/* eslint-disable @typescript-eslint/no-unused-vars -- The timeout parameter is retained for native call-site compatibility. */
import { getQuestAudioUrl } from './api';
import type { VoiceLanguagePreference } from './voice-preferences';

export async function getCachedQuestAudioUri(
  dialogId: number,
  language: VoiceLanguagePreference = 'en-US',
  _timeoutMs = 20_000,
): Promise<string> {
  if (!Number.isSafeInteger(dialogId) || dialogId <= 0) throw new Error('任务语音编号无效。');
  return getQuestAudioUrl(dialogId, language);
}
