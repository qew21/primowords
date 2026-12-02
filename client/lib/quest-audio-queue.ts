import type { AudioPlayer, AudioStatus } from 'expo-audio';
import type { QuestDetail, QuestSummary } from '../types/genshin';
import type { VoiceLanguagePreference } from './voice-preferences';
import { getQuestAudioUrl } from './api';
import { getQuestDialogId } from './quest-reader';
import { readLocalQuestDetail } from './quest-content-store';
import { getAvailableQuestAudioIds } from './quest-audio-availability';

type PlaybackLine = { dialogId: number; index: number };
export type QuestQueueLine = PlaybackLine & {
  questId: number;
  playableIndex: number;
  lineCount: number;
  itemId: string;
  orderRevision: string | undefined;
  uri: string;
};
export type QuestAudioQueueStatus = AudioStatus & {
  questQueueToken?: number;
  questQueueIndex?: number;
  questQueueEnded?: boolean;
  questQueueError?: string;
};

export function getIOSQuestQueuePlayer(player: AudioPlayer) {
  const queue = player as AudioPlayer & {
    loadQuestQueue?: (urls: string[], token: number) => void;
    clearQuestQueue?: () => void;
    setQuestQueueDeadline?: (deadline: number | null) => void;
  };
  if (typeof queue.loadQuestQueue !== 'function' || typeof queue.clearQuestQueue !== 'function'
    || typeof queue.setQuestQueueDeadline !== 'function') {
    throw new Error('当前 iOS 安装包缺少任务后台播放组件，请更新 App 后重试。');
  }
  return queue as typeof queue & Required<Pick<typeof queue, 'loadQuestQueue' | 'clearQuestQueue' | 'setQuestQueueDeadline'>>;
}

function queueLines(detail: QuestDetail, lines: readonly PlaybackLine[], start: number, language: VoiceLanguagePreference): QuestQueueLine[] {
  return lines.slice(start).map((line, position) => ({
    ...line,
    questId: detail.id,
    playableIndex: start + position,
    lineCount: lines.length,
    itemId: String(detail.dialogue[line.index].id),
    orderRevision: detail.dialogueOrderRevision,
    uri: getQuestAudioUrl(line.dialogId, language),
  }));
}

export async function prepareIOSQuestQueue(input: {
  detail: QuestDetail;
  lines: readonly PlaybackLine[];
  start: number;
  followingQuests: readonly QuestSummary[];
  language: VoiceLanguagePreference;
  isCurrent: () => boolean;
}): Promise<QuestQueueLine[]> {
  const { detail, lines, start, followingQuests, language, isCurrent } = input;
  const result = queueLines(detail, lines, start, language);
  // A version can contain dozens of quests. Keep at most four SQLite reads
  // and decoded payloads in flight, and retain only the playable references.
  for (let i = 0; i < followingQuests.length && isCurrent(); i += 4) {
    const batch = await Promise.all(followingQuests.slice(i, i + 4).map(async ({ id }) => {
      const next = await readLocalQuestDetail(id);
      if (!isCurrent()) return [];
      if (!next) throw new Error(`本地任务 #${id} 的正文缺失，请更新本地内容后重试。`);
      const candidates = next.dialogue.flatMap((line, index) => {
        const dialogId = getQuestDialogId(line);
        return dialogId ? [{ dialogId, index }] : [];
      });
      const available = await getAvailableQuestAudioIds(id, candidates.map(line => line.dialogId), language);
      return queueLines(next, candidates.filter(line => available.has(line.dialogId)), 0, language);
    }));
    for (const quest of batch) result.push(...quest);
  }
  return result;
}
