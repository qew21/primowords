import type { PhraseStudyProgress, PhraseStudyProgressResponse } from '../../shared/phrase-study';
import { PHRASE_LEVEL_ONE, PHRASE_LEVEL_TWO, type PhraseStudyLevel } from '../../shared/preferences';
import type { Difficulty, AnkiCard, StudyCardDetails } from '../types/anki';
import type { StudyQueueCard } from '../../shared/study-session';
import { calculateStudySchedule } from '../../shared/study-scheduling';
import { STUDY_DAY_BOUNDARY, studyDayStart, studyDayEnd } from '../../shared/study-day';
import { calculateFsrsSchedule, type PersistedFsrsState } from '../../shared/fsrs-scheduling';
import type { QuestTaskType } from '../types/genshin';
import { resolveLocalPhraseExample } from './phrase-example';
import { stripLocalizedQuestRuby } from './quest-text-format';

type DictionaryShape = {
  schemaVersion: number;
  entries: Record<string, string[]>;
  studyPhrases: Array<{ id: string; phrase: string; level: PhraseStudyLevel }>;
};

export type PhraseExampleTarget = {
  sourceLineId: string;
  questId: number;
  version: string;
  itemId: string;
  dialogId: number;
};

type GeneratedStudyExamples = {
  sourceRevision: string;
  phraseEntries: Record<string, PhraseExampleTarget>;
};

type PhraseBrowseExamples = {
  schemaVersion: number;
  sourceRevision: string;
  lines: Record<string, { en: string; zh: string }>;
  quests: Record<string, PhraseStudyItem['exampleQuest']>;
};

export type PhraseCatalogData = {
  dictionary: DictionaryShape;
  generatedExamples: GeneratedStudyExamples;
  phraseBrowse: PhraseBrowseExamples;
};

export type PhraseStudyItem = {
  id: string;
  phrase: string;
  level: PhraseStudyLevel;
  definition: string;
  exampleTarget: PhraseExampleTarget;
  exampleText: { en: string; zh: string };
  exampleQuest: { questTitle: string; taskType: QuestTaskType; seriesTitle: string };
};

export type PhraseStudyCard = AnkiCard & { study: StudyCardDetails };

let dictionary: DictionaryShape | null = null;
let generatedExamples: GeneratedStudyExamples | null = null;
let phraseBrowse: PhraseBrowseExamples | null = null;

function internalQueueId(id: string) {
  // The shared queue currently uses numeric IDs. This deterministic negative
  // ID keeps local phrase cards separate from positive backend Card IDs.
  return -Number.parseInt(id.slice('phrase-'.length, 'phrase-'.length + 13), 16);
}

export const phraseStudyCatalog: PhraseStudyItem[] = [];
export const phraseStudyCatalogById = new Map<string, PhraseStudyItem>();

export function hydratePhraseStudyCatalog(data: PhraseCatalogData) {
  const nextDictionary = data?.dictionary;
  const nextExamples = data?.generatedExamples;
  const nextBrowse = data?.phraseBrowse;
  if (nextBrowse?.schemaVersion !== 2 || nextBrowse.sourceRevision !== nextExamples?.sourceRevision
    || !nextBrowse.lines || !nextBrowse.quests) {
    throw new Error('词组浏览例句索引与任务数据不一致，请重新部署匹配的 Web 内容。');
  }
  if (nextDictionary?.schemaVersion !== 5 || !Array.isArray(nextDictionary.studyPhrases) || !nextDictionary.entries
    || !nextExamples?.phraseEntries) {
    throw new Error('词组内容版本或结构无效，请重新部署匹配的 Web 内容。');
  }

  const internalIds = new Map<number, string>();
  const catalog = nextDictionary.studyPhrases.map(({ id, phrase, level }) => {
    const entry = nextDictionary.entries[phrase];
    const exampleTarget = nextExamples.phraseEntries[id];
    const exampleText = nextBrowse.lines[`${exampleTarget?.version}/${exampleTarget?.questId}/${exampleTarget?.itemId}`];
    const exampleQuest = nextBrowse.quests[`${exampleTarget?.version}/${exampleTarget?.questId}`];
    if (!/^phrase-[a-f0-9]{32}$/.test(id) || !phrase || !entry?.[1]?.trim()
      || ![PHRASE_LEVEL_ONE, PHRASE_LEVEL_TWO].includes(level)
      || !exampleTarget || !/^\d+-\d+$/.test(exampleTarget.sourceLineId)
      || !Number.isSafeInteger(exampleTarget.questId) || !exampleTarget.version
      || !exampleTarget.itemId || exampleTarget.itemId !== exampleTarget.sourceLineId
      || !Number.isSafeInteger(exampleTarget.dialogId) || exampleTarget.dialogId <= 0
      || typeof exampleText?.en !== 'string' || !exampleText.en.trim() || typeof exampleText.zh !== 'string'
      || typeof exampleQuest?.questTitle !== 'string' || !exampleQuest.questTitle.trim()
      || !['AQ', 'LQ', 'WQ', 'EQ', 'IQ', 'Unknown'].includes(exampleQuest.taskType)
      || typeof exampleQuest.seriesTitle !== 'string') {
      throw new Error(`词组内容缺少释义或任务出处：${phrase || id}。请重新部署匹配的 Web 内容。`);
    }
    const queueId = internalQueueId(id);
    const collision = internalIds.get(queueId);
    if (collision && collision !== id) throw new Error(`词组队列 ID 冲突：${collision} 与 ${id}。请重新生成词组词典。`);
    internalIds.set(queueId, id);
    const visibleExample = stripLocalizedQuestRuby(exampleText);
    if (!visibleExample.en.trim()) {
      throw new Error(`词组「${phrase}」的随包例句缺少正文，请更新内容后重试。`);
    }
    return { id, phrase, level, definition: entry[1], exampleTarget, exampleText: visibleExample, exampleQuest };
  }).sort((left, right) => left.level < right.level ? -1 : left.level > right.level ? 1 : left.phrase < right.phrase ? -1 : left.phrase > right.phrase ? 1 : 0);

  dictionary = nextDictionary;
  generatedExamples = nextExamples;
  phraseBrowse = nextBrowse;
  phraseStudyCatalog.splice(0, phraseStudyCatalog.length, ...catalog);
  phraseStudyCatalogById.clear();
  for (const item of catalog) phraseStudyCatalogById.set(item.id, item);
  dailyNewPhraseOrder = null;
}

function requirePhraseData() {
  if (!dictionary || !generatedExamples || !phraseBrowse) {
    throw new Error('词组内容尚未准备完成，请重试。');
  }
  return { dictionary, generatedExamples, phraseBrowse };
}

let dailyNewPhraseOrder: { dateKey: string; items: readonly PhraseStudyItem[] } | null = null;

function readDailyNewPhraseOrder(dateKey: string): readonly PhraseStudyItem[] {
  if (dailyNewPhraseOrder?.dateKey === dateKey) return dailyNewPhraseOrder.items;

  // Shuffle the whole content catalog before excluding learned phrases. Merely
  // shuffling today's alphabetically selected batch would still spend days on A.
  // This cache holds one day's content references, never account progress.
  let seed = 2166136261;
  for (const character of `phrase-new-v1:${dateKey}`) seed = Math.imul(seed ^ character.charCodeAt(0), 16777619);
  const random = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let value = Math.imul(seed ^ (seed >>> 15), seed | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
  const items = [...phraseStudyCatalog];
  for (let index = items.length - 1; index > 0; index--) {
    const other = Math.floor(random() * (index + 1));
    [items[index], items[other]] = [items[other], items[index]];
  }
  dailyNewPhraseOrder = { dateKey, items };
  return items;
}

export function lookupPhraseDefinition(phrase: string) {
  const { dictionary: currentDictionary } = requirePhraseData();
  return currentDictionary.entries[phrase.trim().toLowerCase().replace(/\s+/g, ' ')]?.[1] ?? null;
}

function toStudyCard(item: PhraseStudyItem, phase: StudyQueueCard<PhraseStudyCard>['phase'], progress?: PhraseStudyProgress): PhraseStudyCard {
  const { example } = resolveLocalPhraseExample(item);
  const { exampleEn, exampleZh, ...selectedExample } = example;
  const study: StudyCardDetails = {
    cardId: item.id,
    queuePhase: phase,
    isFavorite: false,
    kind: 'phrase',
    phraseId: item.id,
    phraseLevel: item.level,
    ...(progress ? { phraseProgress: progress } : {}),
    originQuestTarget: selectedExample.questTarget,
    selectedExample,
    builtInMnemonics: [],
    publicComments: [],
    myComment: null,
  };
  return {
    id: internalQueueId(item.id),
    noteId: 0,
    modelId: 0,
    cardOrd: 0,
    fields: [item.phrase, '', '', item.definition, exampleEn, exampleZh ?? ''],
    front: item.phrase,
    back: item.definition,
    audio: [],
    study,
  };
}

/** Upgrade saved card content without touching ratings, position or progress. */
export function preparePhraseStudyCard<T extends PhraseStudyCard>(card: T): T {
  if (card.study.kind !== 'phrase') return card;
  const item = card.study.phraseId ? phraseStudyCatalogById.get(card.study.phraseId) : undefined;
  if (!item) throw new Error(`当前词组不在随包词组库中（${card.study.phraseId ?? card.study.cardId}），请更新应用内容；学习记录已保留。`);
  const content = toStudyCard(item, card.study.queuePhase, card.study.phraseProgress);
  return {
    ...card, front: content.front, back: content.back, fields: content.fields,
    study: { ...card.study, originQuestTarget: content.study.originQuestTarget, selectedExample: content.study.selectedExample },
  };
}

export type PhraseQueueState = {
  queue: Array<StudyQueueCard<PhraseStudyCard>>;
  progress: Map<string, PhraseStudyProgress>;
  reviewCount: number;
  newCount: number;
};

export function buildTodayPhraseQueue(
  response: PhraseStudyProgressResponse,
  dateKey: string,
  options: { extraNewCards?: number; excludedPhraseIds?: ReadonlySet<string> } = {},
): PhraseQueueState {
  if (!Array.isArray(response.selectedLevels) || response.selectedLevels.length === 0
    || response.selectedLevels.some((level) => level !== PHRASE_LEVEL_ONE && level !== PHRASE_LEVEL_TWO)
    || !Number.isSafeInteger(response.dailyNewCards) || response.dailyNewCards < 1 || response.dailyNewCards > 200
    || !['legacy', 'fsrs'].includes(response.schedulerVersion)
    || !Array.isArray(response.progress) || !Array.isArray(response.introducedTodayPhraseIds)) {
    throw new Error('服务端词组学习进度格式无效，请联系支持；本地词组记录未覆盖。');
  }
  if (options.extraNewCards !== undefined && (!Number.isSafeInteger(options.extraNewCards) || options.extraNewCards < 0 || options.extraNewCards > 50)) {
    throw new Error('追加词组数量无效，请重新打开学习页后重试。');
  }
  const nextStudyDate = response.dayBoundary ? studyDayEnd(dateKey) : Date.parse(`${dateKey}T00:00:00.000Z`) + 24 * 60 * 60 * 1000;
  if (!Number.isFinite(nextStudyDate)) throw new Error('今日日期无效，请刷新后重试。');
  const progress = new Map<string, PhraseStudyProgress>();
  const recordedPhraseIds = new Set<string>();
  for (const record of response.progress) {
    if (!/^phrase-[a-f0-9]{32}$/.test(record.phraseId) || recordedPhraseIds.has(record.phraseId)
      || !Number.isFinite(record.easeFactor) || !Number.isFinite(record.intervalDays)
      || !Number.isFinite(record.reviewCount) || !Number.isFinite(record.nextReview)) {
      throw new Error('服务端词组学习进度格式无效，请联系支持；本地词组记录未覆盖。');
    }
    recordedPhraseIds.add(record.phraseId);
    if (!phraseStudyCatalogById.has(record.phraseId)) {
      // A later curation may move a phrase to “no”. Its historical server row
      // remains intact, but it no longer belongs in the bundled study catalog.
      console.warn(`[phrase-study] skipped ${record.phraseId}: not in the current local study catalog`);
      continue;
    }
    // The server retains a zero-review row as a reset fence so delayed events
    // cannot restore old mastery. To this selector the phrase is new again.
    if (record.reviewCount === 0 && !record.mastered) continue;
    progress.set(record.phraseId, record);
  }

  const introducedToday = new Set<string>();
  for (const id of response.introducedTodayPhraseIds) {
    if (!/^phrase-[a-f0-9]{32}$/.test(id)) throw new Error('今日新学词组记录格式无效，请联系支持。');
    if (!phraseStudyCatalogById.has(id)) {
      console.warn(`[phrase-study] skipped today's introduction ${id}: not in the current local study catalog`);
      continue;
    }
    if (!recordedPhraseIds.has(id)) {
      throw new Error(`词组「${phraseStudyCatalogById.get(id)?.phrase}」有今日学习事件但缺少进度记录，请联系支持。`);
    }
    introducedToday.add(id);
  }

  const selectedLevels = new Set(response.selectedLevels);
  const selectedCatalog = phraseStudyCatalog.filter((item) => selectedLevels.has(item.level));
  const due: Array<StudyQueueCard<PhraseStudyCard>> = [];
  for (const item of selectedCatalog) {
    const record = progress.get(item.id);
    if (!record || record.mastered || record.nextReview >= nextStudyDate) continue;
    if (response.dayBoundary && record.lastReview >= studyDayStart(dateKey)) continue;
    const phase = record.intervalDays < 1 || record.reviewCount < 2 ? 'learning' : 'review';
    due.push({ card: toStudyCard(item, phase, record), phase, source: 'review', learningStep: 0, availableAfter: 0 });
  }

  // An explicit extra batch is independent of the already-used daily quota.
  const newQuota = options.extraNewCards ?? Math.max(0, response.dailyNewCards - introducedToday.size);
  const fresh: Array<StudyQueueCard<PhraseStudyCard>> = [];
  if (newQuota > 0) {
    for (const item of readDailyNewPhraseOrder(dateKey)) {
      if (!selectedLevels.has(item.level) || progress.has(item.id) || introducedToday.has(item.id) || options.excludedPhraseIds?.has(item.id)) continue;
      fresh.push({ card: toStudyCard(item, 'new'), phase: 'new', source: 'new', learningStep: 0, availableAfter: 0 });
      if (fresh.length === newQuota) break;
    }
  }
  return { queue: [...due, ...fresh], progress, reviewCount: due.length, newCount: fresh.length };
}

export function calculatePhraseProgress(
  phraseId: string,
  existing: PhraseStudyProgress | undefined,
  difficulty: Difficulty,
  phase: StudyQueueCard<PhraseStudyCard>['phase'],
  schedulerVersion: 'legacy' | 'fsrs',
  occurredAt: number,
  dateKey: string,
  mastered = false,
): PhraseStudyProgress {
  const schedule = schedulerVersion === 'fsrs'
    ? calculateFsrsSchedule(difficulty, existing ? {
        easeFactor: existing.easeFactor, intervalDays: existing.intervalDays,
        reviewCount: existing.reviewCount, fsrsState: existing.fsrsState,
      } : null, occurredAt)
    : calculateStudySchedule(difficulty, existing ? {
        easeFactor: existing.easeFactor, intervalDays: existing.intervalDays, reviewCount: existing.reviewCount,
      } : null, occurredAt, phase, dateKey, STUDY_DAY_BOUNDARY);
  const fsrsState = 'fsrsState' in schedule ? schedule.fsrsState as PersistedFsrsState : undefined;
  return {
    phraseId,
    easeFactor: schedule.easeFactor,
    intervalDays: schedule.intervalDays,
    lastReview: occurredAt,
    nextReview: schedule.nextReviewMs,
    reviewCount: schedule.reviewCount,
    difficulty,
    mastered,
    schedulerVersion,
    ...(fsrsState ? { fsrsState } : {}),
  };
}
