import type { SelectedExample } from '../types/anki';
import type { PhraseStudyItem } from './phrase-catalog';

export type PhraseExample = { example: SelectedExample; dialogId: number };

/** All targets and text are checked against quest packs/audio at bundle time. */
export function resolveLocalPhraseExample(item: PhraseStudyItem): PhraseExample {
  const target = item.exampleTarget;
  const quest = item.exampleQuest;
  if (!/^\d+-\d+$/.test(target.sourceLineId) || target.itemId !== target.sourceLineId
    || !Number.isSafeInteger(target.questId) || !target.version
    || !Number.isSafeInteger(target.dialogId) || target.dialogId <= 0
    || !item.exampleText?.en?.trim() || typeof item.exampleText.zh !== 'string'
    || !quest?.questTitle?.trim() || typeof quest.seriesTitle !== 'string'
    || !['AQ', 'LQ', 'WQ', 'EQ', 'IQ', 'Unknown'].includes(quest.taskType)) {
    throw new Error(`词组「${item.phrase}」的随包例句或任务信息无效，请重新生成并打包词组内容。`);
  }
  return {
    dialogId: target.dialogId,
    example: {
      sourceCode: 'genshin', sourceName: '原神任务对白',
      exampleEn: item.exampleText.en, exampleZh: item.exampleText.zh,
      contextTitle: quest.questTitle, isFallback: false, canOpenQuest: true,
      questTarget: {
        questId: target.questId, version: target.version, itemId: target.itemId,
        section: 'dialogue', questTitle: quest.questTitle, taskType: quest.taskType,
        ...(quest.seriesTitle ? { seriesTitle: quest.seriesTitle } : {}),
      },
      audioTarget: { type: 'quest', dialogId: target.dialogId },
    },
  };
}
