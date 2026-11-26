import excludedQuestIds from './excluded-genshin-quest-ids.json';

export const EXCLUDED_GENSHIN_QUEST_IDS: ReadonlySet<number> = new Set(excludedQuestIds.questIds);

export function isExcludedGenshinQuestId(questId: number | string | null | undefined) {
  const normalizedId = typeof questId === 'number' ? questId : Number(questId);
  return Number.isSafeInteger(normalizedId) && EXCLUDED_GENSHIN_QUEST_IDS.has(normalizedId);
}
