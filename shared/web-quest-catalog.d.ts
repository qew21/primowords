import type { QuestCatalogResponse, QuestSummary } from '../client/types/genshin';
import type { LocalQuestCatalogOptions } from '../client/lib/quest-content-store.types';

type WebQuestCatalog = {
  generatedAt: string;
  latestSnapshot: string;
  quests: QuestSummary[];
};

export function buildWebQuestCatalogResponse(input: {
  catalog: WebQuestCatalog;
  versions: QuestCatalogResponse['versions'];
  audioQuestIds: Set<number>;
  options?: LocalQuestCatalogOptions;
}): QuestCatalogResponse;
