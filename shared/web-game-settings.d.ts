import type { GameSettingCategoryCode, GameSettingsResponse } from '../client/types/genshin';
import type { LocalGameSettingsOptions } from '../client/lib/quest-content-store.types';

type WebGameSettingsCatalog = {
  schemaVersion: number;
  generatedAt: string;
  game: 'Genshin';
  categories: GameSettingsResponse['categories'];
  entries: Record<string, GameSettingsResponse['entries']>;
};

export function buildWebGameSettingsResponse(input: {
  settings: WebGameSettingsCatalog;
  options?: LocalGameSettingsOptions & { category?: GameSettingCategoryCode | null };
}): GameSettingsResponse;
