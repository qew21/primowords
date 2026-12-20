import archive from '../../shared/archive-categories.json';
import type { GameSettingEntry, GameSettingReaderCategoryCode } from '../types/genshin';

export type GameSettingsView =
  | { kind: 'catalog' }
  | { kind: 'battle-roster' }
  | { kind: 'reader'; entryId: string; category: GameSettingReaderCategoryCode }
  | { kind: 'entry'; entry: GameSettingEntry }
  | { kind: 'voice'; characterId: string; voiceKind: 'character' | 'battle'; lineId?: string; fromSearch?: boolean };

export function isGameSettingReaderCategory(code: string): code is GameSettingReaderCategoryCode {
  return code === 'books' || code === 'documents' || code === 'sceneTexts' || code === 'skills' || code === 'equipment' || Object.prototype.hasOwnProperty.call(archive, code);
}

// These avatar records have game entries but no standalone friendship voice profile.
export const CHARACTER_WITHOUT_VOICE_PROFILE_IDS = [
  '10000005', '10000007', '10000075', '10000117', '10000118',
  '10000134', '10000135', '10000140', '10000143', '10000147', '10000149',
  '10000901', '10000902', '10000998', '10000999',
].map((id) => `characters:${id}`);

export function gameSettingAction(entry: GameSettingEntry): 'reader' | 'voice' | 'name' {
  if (isGameSettingReaderCategory(entry.category)) return 'reader';
  if (entry.category === 'characters' && !CHARACTER_WITHOUT_VOICE_PROFILE_IDS.includes(`characters:${entry.id.replace(/^characters:/, '')}`)) return 'voice';
  return 'name';
}

export function gameSettingsParentView(view: GameSettingsView): GameSettingsView | null {
  if (view.kind === 'voice' && view.voiceKind === 'battle' && !view.fromSearch) return { kind: 'battle-roster' };
  if (view.kind === 'voice' || view.kind === 'battle-roster' || view.kind === 'reader' || view.kind === 'entry') return { kind: 'catalog' };
  return null;
}
