import type { CharacterVoice } from '../types/genshin';
import { getLoadedLocalBattleVoiceCatalog, loadLocalBattleVoiceCatalog } from './web-content-voice-data.web';

export function getLocalBattleVoiceCatalog(): readonly CharacterVoice[] {
  return getLoadedLocalBattleVoiceCatalog() ?? [];
}

export async function loadLocalBattleVoiceCatalogAsync(): Promise<readonly CharacterVoice[]> {
  return loadLocalBattleVoiceCatalog();
}

export async function readLocalBattleVoice(characterId: string): Promise<CharacterVoice | null> {
  const entries = await loadLocalBattleVoiceCatalog();
  return entries.find((entry) => entry.id === characterId) ?? null;
}
