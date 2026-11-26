import type { TodayStudyResponse } from '../types/anki';
import { STUDY_VOCABULARY_COUNT, STUDY_VOCABULARY_REVISION } from './study-vocabulary-revision.generated';
import { selectLocalPhonetic } from '../../shared/phonetics.js';
import { lookupExactGhosunPhonetic } from '../../shared/ghosun-knowledge';
import type { StudyQueueSnapshot } from '../../shared/study-session';
import { isStandardVocabularyWord } from '../../shared/standard-vocabulary';
import { lookupStudyDefinitions } from './study-definitions';
import { lookupStudyMnemonics } from './study-mnemonics';
import { getWebContentLexicalData } from './web-content-study-data';

type LocalDictionary = {
  schemaVersion: number;
  entries: Record<string, string[]>;
  studyVocabulary?: { schemaVersion: number; count: number; sourceRevision: string };
};

function getEntries() {
  const data = getWebContentLexicalData().questDictionary as LocalDictionary;
  if (data.schemaVersion !== 2 || data.studyVocabulary?.schemaVersion !== 1
    || data.studyVocabulary.sourceRevision !== STUDY_VOCABULARY_REVISION
    || data.studyVocabulary.count !== STUDY_VOCABULARY_COUNT || !data.entries) {
    throw new Error('内容包中的单词词典版本或结构无效，请重新部署匹配的 Web 内容。');
  }
  return data.entries;
}

function isRetiredVocabularyWord(word: string) {
  return getWebContentLexicalData().retiredVocabulary.words.includes(word);
}

export function prepareLocalStudyVocabulary(response: TodayStudyResponse): TodayStudyResponse {
  const catalog = getEntries();
  const cards = response.cards.flatMap((card, index) => {
    if (!isLocalStudyCardEligible(card)) return [];
    const prepared = prepareCard(card, catalog);
    return [{ ...prepared, study: { ...prepared.study, queuePhase: prepared.study.queuePhase ?? (index < response.reviewCount ? 'review' : 'new') } }];
  });
  const reviewCount = cards.filter(card => card.study.queuePhase !== 'new').length;
  return { ...response, cards, reviewCount, newCount: cards.length - reviewCount };
}

export function filterLocalStudyQueue<T extends TodayStudyResponse['cards'][number]>(snapshot: StudyQueueSnapshot<T> | null) {
  return snapshot ? { ...snapshot, cards: snapshot.cards.filter(item => isLocalStudyCardEligible(item.card)) } : null;
}

export function localStudyCardExclusion(card: TodayStudyResponse['cards'][number]) {
  if (card.study.kind === 'phrase') return null;
  const catalog = getEntries();
  const word = (card.fields?.[0] || card.front || '').trim().toLowerCase();
  if (isRetiredVocabularyWord(word)) return 'retired-missing-definition';
  const content = catalog[word];
  if (!word || !content) return 'missing-local-word';
  if (!isStandardVocabularyWord(word)) return 'outside-standard-vocabulary';
  if (typeof content[1] !== 'string' || !content[1].trim()) return 'missing-local-definition';
  return selectLocalPhonetic(content, lookupExactGhosunPhonetic(word)) ? null : 'missing-local-phonetic';
}

export function isLocalStudyCardEligible(card: TodayStudyResponse['cards'][number]) {
  return localStudyCardExclusion(card) === null;
}

export function summarizeLocalStudyExclusions(cards: TodayStudyResponse['cards']) {
  const reasons: Record<string, number> = {};
  const samples: Array<{ cardId: number; word: string; reason: string }> = [];
  let count = 0;
  for (const card of cards) {
    const reason = localStudyCardExclusion(card);
    if (!reason) continue;
    count++;
    reasons[reason] = (reasons[reason] ?? 0) + 1;
    if (samples.length < 20) samples.push({ cardId: card.id, word: card.fields?.[0] || card.front || '', reason });
  }
  return { count, reasons, samples };
}

export function prepareLocalStudyCard(card: TodayStudyResponse['cards'][number]) {
  return prepareCard(card, getEntries());
}

function prepareCard(card: TodayStudyResponse['cards'][number], catalog: Record<string, string[]>) {
  if (card.study.kind === 'phrase') return card;
  const word = (card.fields?.[0] || card.front || '').trim();
  const content = catalog[word.toLowerCase()];
  if (!word || !content || !content[1]?.trim()) {
    throw new Error(`内容包中的词典缺少学习词条或释义「${word || card.id}」，请重新部署匹配的 Web 内容；本次学习记录未更改。`);
  }
  const fields = [...(card.fields ?? [])];
  while (fields.length < 6) fields.push('');
  fields[0] = word;
  fields[1] = selectLocalPhonetic(content, lookupExactGhosunPhonetic(word)) ?? '';
  const definition = lookupStudyDefinitions(word)?.brief ?? content[1];
  fields[3] = definition;
  const builtInMnemonics = lookupStudyMnemonics(word);
  const previous = card.study.builtInMnemonics;
  const study = Array.isArray(previous) && previous.length === builtInMnemonics.length
    && previous.every((note, index) => note === builtInMnemonics[index])
    ? card.study : { ...card.study, builtInMnemonics };
  return { ...card, fields, front: word, back: definition, study };
}
