import type { SavedSentenceSource } from '../../shared/saved-sentences';
import { getBattleVoiceAudioUrl, getCharacterVoiceAudioUrl, getQuestAudioUrl } from './api';
import { publicClientConfig } from './public-client-config';
import { getAvailableQuestAudioIds } from './quest-audio-availability';
import type { SavedSentenceContent } from './saved-sentence-content';
import { DEFAULT_SENTENCE_PRESENTATION, sentenceVoiceLanguage, type SentencePresentation } from './sentence-presentation';

export async function resolveSharedSentenceAudioUrl(
  source: SavedSentenceSource,
  content: SavedSentenceContent,
  presentation: SentencePresentation = DEFAULT_SENTENCE_PRESENTATION,
) {
  if (publicClientConfig.localMode && !publicClientConfig.gameVoiceOrigin) return null;
  const language = sentenceVoiceLanguage(presentation);
  if (source.kind === 'quest' && content.dialogId) {
    const available = await getAvailableQuestAudioIds(source.questId, [content.dialogId], language);
    return available.has(content.dialogId) ? getQuestAudioUrl(content.dialogId, language) : null;
  }
  if (!content.voiceAudioAvailable) return null;
  if (source.kind === 'characterVoice') return getCharacterVoiceAudioUrl(source.characterId, source.lineId, language);
  if (source.kind === 'battleVoice') return getBattleVoiceAudioUrl(source.characterId, source.lineId, language);
  return null;
}
