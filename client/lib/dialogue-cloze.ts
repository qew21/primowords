import type { StudySessionHistoryCard } from '../../shared/study-session';
import type { SelectedExample, TodayStudyResponse } from '../types/anki';
import { studyDateKey } from '../../shared/study-day';
import { clozeWordForms, normalizeClozeAnswer } from './study-example-highlight';
import { stripQuestRuby } from './quest-text-format';

export { normalizeClozeAnswer } from './study-example-highlight';

export type ClozeStudyCard = TodayStudyResponse['cards'][number];
export type DialogueClozeQuestion = {
  reviewEventId?: string;
  word: string;
  definition: string;
  example: SelectedExample;
  parts: Array<{ text: string; blank: boolean }>;
  answer: string;
};
export type DialogueClozeResult = { question: DialogueClozeQuestion; input: string; matched: boolean; helped: boolean; revealed: boolean };

export function cleanClozeText(value: string | null | undefined): string {
  return stripQuestRuby(value ?? '').replace(/\[sound:[^\]]+]/g, '').replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ').trim();
}

export function createDialogueClozeQuestion(card: ClozeStudyCard, example: SelectedExample): DialogueClozeQuestion | null {
  if (example.sourceCode !== 'genshin') return null;
  const word = normalizeClozeAnswer(cleanClozeText(card.fields?.[0] || card.front));
  if (!/^[a-z]+(?:['-][a-z]+)*$/.test(word)) return null;
  const en = cleanClozeText(example.exampleEn);
  const zh = cleanClozeText(example.exampleZh);
  // The translation is the normal exercise prompt, so untranslated lines
  // cannot produce a usable question.
  if (!zh) return null;
  const forms = clozeWordForms(word);
  const parts = en.split(/([A-Za-z]+(?:['’][A-Za-z]+|[-‐‑‒–—−][A-Za-z]+)*)/g)
    .filter(Boolean).map(text => ({ text, blank: forms.has(normalizeClozeAnswer(text)) }));
  const answers = new Set(parts.filter(part => part.blank).map(part => normalizeClozeAnswer(part.text)));
  // A single input cannot represent two distinct inflections in the same line.
  // Reject those lines rather than leak one of the other forms as a hint.
  if (answers.size !== 1 || !parts.some(part => !part.blank && /[A-Za-z]/.test(part.text))) return null;
  return { word, definition: cleanClozeText(card.fields?.[3] || card.back), example: { ...example, exampleEn: en, exampleZh: zh }, parts, answer: [...answers][0] };
}

export function todayStudiedHistory(history: Array<StudySessionHistoryCard<ClozeStudyCard>>, dateKey: string) {
  return history.filter(item => {
    if (!Number.isFinite(item.answeredAt) || item.answeredAt <= 0) throw new Error('今日作答记录的日期无效，请返回学习页后重试。');
    return studyDateKey(item.answeredAt) === dateKey;
  });
}

export function shufflePracticeOptions<T>(options: readonly T[], random = Math.random): T[] {
  const shuffled = [...options];
  for (let index = shuffled.length - 1; index > 0; index--) {
    const other = Math.floor(random() * (index + 1));
    [shuffled[index], shuffled[other]] = [shuffled[other], shuffled[index]];
  }
  return shuffled;
}

export function selectClozeRound(questions: DialogueClozeQuestion[], random = Math.random): DialogueClozeQuestion[] {
  return shufflePracticeOptions(questions, random).slice(0, 10);
}
