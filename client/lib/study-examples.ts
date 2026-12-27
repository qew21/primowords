import type { SelectedExample } from '../types/anki';
import { isExcludedGenshinQuestId } from '../../shared/excluded-genshin-quest-ids';
import { findBundledStudyCharacterVoiceExample, lookupLocalCharacterVoiceName } from './character-voice-store';
import { lookupAdditionalQuestExamples, lookupBaseVocabularyExample, lookupGenshinExampleOverride } from './word-knowledge';
import { stripQuestRuby } from './quest-text-format';

export type QuestStudyExample = SelectedExample & {
  exampleEn: string;
  exampleZh: string;
  questTarget: NonNullable<SelectedExample['questTarget']>;
};

export function toQuestStudyExample(
  example: NonNullable<ReturnType<typeof lookupGenshinExampleOverride>> | ReturnType<typeof lookupAdditionalQuestExamples>[number],
): QuestStudyExample {
  const dialogId = Number(example.dialogId);
  return {
    sourceCode: 'genshin',
    sourceName: 'Genshin',
    exampleEn: stripQuestRuby(example.exampleEn),
    exampleZh: stripQuestRuby(example.exampleZh),
    contextTitle: example.questTitle,
    isFallback: false,
    canOpenQuest: example.canOpenQuest ?? true,
    questTarget: {
      questId: example.questId,
      version: example.version,
      questTitle: example.questTitle,
      speakerNameZh: example.speakerNameZh,
      section: 'dialogue',
      itemId: example.itemId,
    },
    audioTarget: example.audioAvailableEnUS && Number.isSafeInteger(dialogId) && dialogId > 0
      ? { type: 'quest', dialogId }
      : null,
  };
}

export function formatQuestExampleSourceLabel(target: { questTitle: string; speakerNameZh?: string | null; version: string }, en: boolean) {
  const speakerName = target.speakerNameZh?.trim();
  return [
    en ? `Quest: ${target.questTitle}` : `任务：${target.questTitle}`,
    speakerName ? (en ? `Speaker: ${speakerName}` : `角色：${speakerName}`) : null,
    `v${target.version}`,
  ].filter(Boolean).join(' · ');
}

export function resolveLocalStudyExample(word: string): SelectedExample | null {
  if (!word) return null;

  const curated = lookupGenshinExampleOverride(word);
  const questMatch = curated && !isExcludedGenshinQuestId(curated.questId)
    ? toQuestStudyExample(curated)
    : null;
  if (questMatch?.audioTarget) return questMatch;
  const otherVoicedQuest = lookupAdditionalQuestExamples(word).find(example =>
    example.audioAvailableEnUS && Number.isSafeInteger(example.dialogId) && Number(example.dialogId) > 0
    && !isExcludedGenshinQuestId(example.questId),
  );
  if (otherVoicedQuest) return toQuestStudyExample(otherVoicedQuest);

  const characterMatch = findBundledStudyCharacterVoiceExample(word);
  if (characterMatch) {
    return {
      sourceCode: 'genshin',
      sourceName: '有声素材',
      exampleEn: stripQuestRuby(characterMatch.en),
      exampleZh: stripQuestRuby(characterMatch.zh),
      contextTitle: lookupLocalCharacterVoiceName(characterMatch.characterId) ?? '角色语音',
      isFallback: false,
      audioTarget: { type: 'character', characterId: characterMatch.characterId, lineId: characterMatch.lineId },
    };
  }
  if (questMatch) return questMatch;
  return null;
}

export function cleanField(value: string | undefined | null): string {
  if (!value) return '';
  return stripQuestRuby(value)
    .replace(/\\n/g, ' ')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\[sound:[^\]]+\]/g, '')
    .replace(/<img[^>]*>/gi, '')
    .replace(/<[^>]+>/g, '')
    .replace(/\b\d+-[A-Za-z0-9_-]+\.(png|jpe?g|gif|webp)\b/gi, '')
    .replace(/Word\s*List\s*\d+/gi, '')
    .replace(/\.mp3/gi, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeExampleText(value: string): string {
  return cleanField(value).toLocaleLowerCase().replace(/[^\p{L}\p{N}']+/gu, ' ').trim();
}

export function additionalStudyExamples(word: string, exampleEn: string, questId?: number) {
  const primaryText = normalizeExampleText(exampleEn);
  return lookupAdditionalQuestExamples(word)
    .filter((candidate) => candidate.questId !== questId
      && !isExcludedGenshinQuestId(candidate.questId)
      && normalizeExampleText(candidate.exampleEn) !== primaryText)
    .slice(0, 2)
    .map(toQuestStudyExample);
}

export function vocabularyExamples(word: string): SelectedExample[] {
  const example = resolveLocalStudyExample(word);
  const base = example ? null : lookupBaseVocabularyExample(word);
  const exampleEn = cleanField(example?.exampleEn ?? base?.en);
  const exampleZh = cleanField(example?.exampleZh ?? base?.zh);
  const more = additionalStudyExamples(word, exampleEn, example?.questTarget?.questId);
  if (!exampleEn) return more;
  const source = example ?? { sourceCode: 'vocabulary', sourceName: 'Vocabulary', isFallback: true };
  return [{ ...source, exampleEn, exampleZh }, ...more];
}
