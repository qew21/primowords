import type { SelectedExample } from '../types/anki';
import { getCharacterVoiceAudioUrl } from './api';
import { getCachedRemoteAudioUri, getCachedVocabularyExampleAudioUri } from './audio-cache';
import { getCachedQuestAudioUri } from './quest-audio-cache';

export function studyExampleAudioUri(
  word: string, text: string, target: SelectedExample['audioTarget'], quest: SelectedExample['questTarget'],
) {
  if (target?.type === 'quest') return getCachedQuestAudioUri(target.dialogId, 'en-US', 10_000);
  if (target?.type === 'character') {
    return getCachedRemoteAudioUri(
      `character:${target.characterId}:${target.lineId}`,
      getCharacterVoiceAudioUrl(target.characterId, target.lineId),
      10_000,
    );
  }
  return getCachedVocabularyExampleAudioUri(word, text, quest);
}
