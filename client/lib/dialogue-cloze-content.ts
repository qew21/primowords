import type { StudySessionHistoryCard } from '../../shared/study-session';
import { isExcludedGenshinQuestId } from '../../shared/excluded-genshin-quest-ids';
import type { SelectedExample } from '../types/anki';
import { findBestLocalCharacterVoiceExample, lookupLocalCharacterVoiceName } from './character-voice-store';
import { lookupGenshinExampleOverride } from './word-knowledge';
import { cleanClozeText, createDialogueClozeQuestion, normalizeClozeAnswer, todayStudiedHistory, type ClozeStudyCard, type DialogueClozeQuestion } from './dialogue-cloze';

export function buildTodayDialogueCloze(history: Array<StudySessionHistoryCard<ClozeStudyCard>>, dateKey: string) {
  const questions: DialogueClozeQuestion[] = [];
  const words = new Set<string>();
  let unavailable = 0;
  let invalidExampleCount = 0;
  const invalidExampleWords: string[] = [];
  for (const { card, reviewEventId } of todayStudiedHistory(history, dateKey)) {
    const word = normalizeClozeAnswer(cleanClozeText(card.fields?.[0] || card.front));
    if (!word || words.has(word)) continue;
    words.add(word);
    const quest = lookupGenshinExampleOverride(word);
    let example: SelectedExample | null = quest && !isExcludedGenshinQuestId(quest.questId) ? {
      sourceCode: 'genshin', sourceName: '原神', exampleEn: quest.exampleEn, exampleZh: quest.exampleZh,
      contextTitle: quest.questTitle, isFallback: false, canOpenQuest: quest.canOpenQuest ?? true,
      questTarget: { questId: quest.questId, version: quest.version, questTitle: quest.questTitle, section: 'dialogue', itemId: quest.itemId },
      audioTarget: quest.audioAvailableEnUS && quest.dialogId ? { type: 'quest', dialogId: Number(quest.dialogId) } : null,
    } : null;
    // One invalid source line must not cancel practice for the remaining words.
    // Do not substitute dictionary text or an older source for the broken line.
    if (example && !example.exampleEn.trim()) {
      unavailable++;
      invalidExampleCount++;
      if (invalidExampleWords.length < 20) invalidExampleWords.push(word);
      continue;
    }
    // Both providers read bundled Genshin text. Never use generic card fields or
    // dictionary examples, even if they contain the same English word.
    let question = example ? createDialogueClozeQuestion(card, example) : null;
    if (!question) {
      const voice = findBestLocalCharacterVoiceExample(word);
      example = voice ? { sourceCode: 'genshin', sourceName: '原神', exampleEn: voice.en, exampleZh: voice.zh,
        contextTitle: lookupLocalCharacterVoiceName(voice.characterId) || '角色语音', isFallback: false,
        audioTarget: { type: 'character', characterId: voice.characterId, lineId: voice.lineId } } : null;
      question = example ? createDialogueClozeQuestion(card, example) : null;
    }
    if (question) questions.push({ ...question, reviewEventId });
    else unavailable++;
  }
  return { questions, unavailable, invalidExampleCount, invalidExampleWords };
}
