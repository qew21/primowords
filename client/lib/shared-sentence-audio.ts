import type { SavedSentenceSource } from '../../shared/saved-sentences';
import { getBattleVoiceAudioUrl, getCharacterVoiceAudioUrl, getQuestAudioUrl } from './api';
import { publicClientConfig } from './public-client-config';
import { getAvailableQuestAudioIds } from './quest-audio-availability';
import type { SavedSentenceContent } from './saved-sentence-content';

export async function resolveSharedSentenceAudioUrl(source: SavedSentenceSource, content: SavedSentenceContent) {
  if (publicClientConfig.localMode) return null;
  if (source.kind === 'quest' && content.dialogId) {
    const available = await getAvailableQuestAudioIds(source.questId, [content.dialogId], 'en-US');
    return available.has(content.dialogId) ? getQuestAudioUrl(content.dialogId, 'en-US') : null;
  }
  if (!content.voiceAudioAvailable) return null;
  if (source.kind === 'characterVoice') return getCharacterVoiceAudioUrl(source.characterId, source.lineId, 'en-US');
  if (source.kind === 'battleVoice') return getBattleVoiceAudioUrl(source.characterId, source.lineId, 'en-US');
  return null;
}
