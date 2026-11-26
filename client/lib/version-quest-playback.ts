import type { QuestSummary } from '../types/genshin';

export type VersionPlaybackCheckpoint = {
  questId: number;
  dialogueIndex: number;
  itemId?: string;
  dialogueOrderRevision?: string;
};

export function buildVersionVoicedQuestQueue(quests: QuestSummary[]) {
  const seen = new Set<number>();
  return quests.filter((quest) => {
    if (!quest.hasAudio || seen.has(quest.id)) return false;
    seen.add(quest.id);
    return true;
  });
}

export function getVersionPlaybackProgress(
  questIndex: number,
  questCount: number,
  dialogueIndex: number,
  dialogueCount: number,
) {
  if (questCount <= 0) return 0;
  const questFraction = dialogueCount > 0
    ? Math.max(0, Math.min(1, (dialogueIndex + 1) / dialogueCount))
    : 0;
  return Math.max(0, Math.min(1, (questIndex + questFraction) / questCount));
}

export function resolveVersionPlaybackCheckpoint(
  quests: QuestSummary[],
  checkpoint: VersionPlaybackCheckpoint | null,
) {
  if (!checkpoint || !Number.isSafeInteger(checkpoint.questId) || checkpoint.questId <= 0) {
    return { questIndex: 0, dialogueIndex: 0 };
  }
  const questIndex = quests.findIndex((quest) => quest.id === checkpoint.questId);
  if (questIndex < 0) return { questIndex: 0, dialogueIndex: 0 };
  const dialogueIndex = Number.isSafeInteger(checkpoint.dialogueIndex) && checkpoint.dialogueIndex >= 0
    ? checkpoint.dialogueIndex
    : 0;
  return { questIndex, dialogueIndex };
}
