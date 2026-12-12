import { lookupGhosunKnowledge } from './content-knowledge-helpers.web';
import { getWebContentWordKnowledgeData } from './web-content-study-data';
import { lookupSentenceWord, normalizeSentenceWord, ownDictionaryEntry } from './sentence-tools';
import { getLocalCharacterVoiceWords } from './character-voice-store';
import { isExcludedGenshinQuestId } from '../../shared/excluded-genshin-quest-ids';
import { stripQuestRuby } from './quest-text-format';

export type LocalWordKnowledge = {
  phonetic: string | null;
  partOfSpeech: string | null;
  definition: string | null;
  learningNotes: string[];
  frequency: LocalWordFrequency | null;
};

export type LocalWordFrequency = {
  cocaRank: number | null;
  bncRank: number | null;
  dictionaryEntry: boolean;
};

export type LocalVocabularyExample = { en: string; zh: string };

type GenshinExampleOverrideEntry = {
  reason: 'new-coverage' | 'voiced-upgrade' | 'generated';
  exampleEn: string;
  exampleZh: string;
  questId: number;
  version: string;
  questTitle: string;
  itemId: string;
  dialogId: string;
  speakerNameZh?: string | null;
  audioAvailableEnUS: boolean;
  audioAvailableJaJP: boolean;
  canOpenQuest?: boolean;
};

export type LocalGenshinExampleOverride = GenshinExampleOverrideEntry;

type GeneratedGenshinExampleEntry = Omit<GenshinExampleOverrideEntry, 'reason' | 'audioAvailableJaJP' | 'canOpenQuest' | 'dialogId' | 'speakerNameZh'> & {
  dialogId: number | null;
  speakerNameZh: string | null;
  audioAvailableEnUS: boolean;
  canOpenQuest: boolean;
};

function hasEnglishExampleAudio(example: Pick<GenshinExampleOverrideEntry, 'audioAvailableEnUS' | 'dialogId'> | Pick<GeneratedGenshinExampleEntry, 'audioAvailableEnUS' | 'dialogId'>) {
  return Boolean(example.audioAvailableEnUS && example.dialogId);
}

function containsExactHeadword(example: Pick<GenshinExampleOverrideEntry, 'exampleEn'> | Pick<GeneratedGenshinExampleEntry, 'exampleEn'>, word: string) {
  const text = stripQuestRuby(example.exampleEn);
  const tokens = text.match(/[A-Za-z]+(?:['’][A-Za-z]+|[-‐‑‒–—−][A-Za-z]+)*/g) ?? [];
  return tokens.some((token) => normalizeSentenceWord(token) === word);
}

export function lookupAdditionalQuestExamples(word: string): GeneratedGenshinExampleEntry[] {
  const { generatedExamples } = getWebContentWordKnowledgeData();
  const normalized = normalizeSentenceWord(word);
  if (!Object.prototype.hasOwnProperty.call(generatedExamples.candidateEntries, normalized)) return [];
  return generatedExamples.candidateEntries[normalized].map((id) => generatedExamples.candidateLines[id] as unknown as GeneratedGenshinExampleEntry);
}

let localCharacterVoiceWords: ReadonlySet<string> | null = null;

export function lookupGenshinExampleOverride(word: string): LocalGenshinExampleOverride | null {
  const { vocabularyOverrides, generatedExamples } = getWebContentWordKnowledgeData();
  const normalized = normalizeSentenceWord(word);
  const curated = ownDictionaryEntry(vocabularyOverrides.entries, normalized) as GenshinExampleOverrideEntry | undefined;
  let curatedExample: LocalGenshinExampleOverride | null = null;
  if (curated) {
    const targetKey = `${curated.version}/${curated.questId}/${curated.itemId}`;
    const speakerNameZh = generatedExamples.curatedSpeakerNamesByTarget[targetKey];
    if (!Object.prototype.hasOwnProperty.call(generatedExamples.curatedSpeakerNamesByTarget, targetKey)) {
      throw new Error(`原神例句“${word}”缺少中文说话者索引，请重新生成匹配的内容包。`);
    }
    curatedExample = { ...curated, speakerNameZh };
  }
  const generated = ownDictionaryEntry(generatedExamples.entries, normalized) as unknown as GeneratedGenshinExampleEntry | undefined;
  const generatedExample: LocalGenshinExampleOverride | null = generated ? {
    ...generated,
    reason: 'generated',
    dialogId: generated.dialogId === null ? '' : String(generated.dialogId),
    audioAvailableJaJP: false,
  } : null;
  if (!curatedExample) return generatedExample;
  if (!generatedExample) return curatedExample;

  const curatedHasAudio = hasEnglishExampleAudio(curatedExample);
  const generatedHasAudio = hasEnglishExampleAudio(generatedExample);
  if (curatedHasAudio !== generatedHasAudio) return generatedHasAudio ? generatedExample : curatedExample;
  const curatedHasExactHeadword = containsExactHeadword(curatedExample, normalized);
  const generatedHasExactHeadword = containsExactHeadword(generatedExample, normalized);
  return generatedHasExactHeadword && !curatedHasExactHeadword ? generatedExample : curatedExample;
}

export function hasLocalGenshinDialogueExample(word: string): boolean {
  const normalized = normalizeSentenceWord(word);
  const questExample = lookupGenshinExampleOverride(normalized);
  if (questExample && !isExcludedGenshinQuestId(questExample.questId)) return true;
  localCharacterVoiceWords ??= getLocalCharacterVoiceWords(Object.keys(getWebContentWordKnowledgeData().dictionary));
  return localCharacterVoiceWords.has(normalized);
}

export function lookupBaseVocabularyExample(word: string): LocalVocabularyExample | null {
  const entry = ownDictionaryEntry(getWebContentWordKnowledgeData().dictionary, normalizeSentenceWord(word));
  if (!entry?.exampleEn) return null;
  return { en: entry.exampleEn, zh: entry.exampleZh || '' };
}

export function lookupVocabularyExample(word: string): LocalVocabularyExample | null {
  const override = lookupGenshinExampleOverride(word);
  if (override) return { en: override.exampleEn, zh: override.exampleZh };
  return lookupBaseVocabularyExample(word);
}

export function lookupWordFrequency(word: string): LocalWordFrequency | null {
  return ownDictionaryEntry(getWebContentWordKnowledgeData().dictionary, normalizeSentenceWord(word))?.frequency ?? null;
}

export function formatWordFrequencyLabel(frequency: LocalWordFrequency | null): string {
  if (!frequency) return '暂无词频数据';
  if (!frequency.dictionaryEntry) return 'ECDICT 未收录';
  if (frequency.cocaRank === null && frequency.bncRank === null) return 'COCA/BNC 暂无排名';
  const coca = frequency.cocaRank === null ? 'COCA 无排名' : `COCA #${frequency.cocaRank}`;
  const bnc = frequency.bncRank === null ? 'BNC 无排名' : `BNC #${frequency.bncRank}`;
  return `${coca} · ${bnc}`;
}

function inferPartOfSpeech(definition: string | null) {
  return definition?.match(/(?:^|[;；\s])((?:n|v|vt|vi|adj|adv|prep|pron|conj|num|art|aux)\.)/i)?.[1] || null;
}

export function lookupWordKnowledge(word: string): LocalWordKnowledge {
  const normalized = normalizeSentenceWord(word);
  const ghosun = lookupGhosunKnowledge(normalized);
  const lexical = lookupSentenceWord(normalized);
  const wordData = ownDictionaryEntry(getWebContentWordKnowledgeData().dictionary, normalized);
  return {
    phonetic: lexical.phonetic,
    partOfSpeech: lexical.partOfSpeech || inferPartOfSpeech(lexical.definition),
    definition: lexical.definition,
    learningNotes: ghosun.learningNotes.length ? ghosun.learningNotes : wordData?.learningNotes || [],
    frequency: wordData?.frequency ?? null,
  };
}
