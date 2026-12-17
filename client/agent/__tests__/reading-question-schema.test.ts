import type { QuestDetail } from '../../types/genshin';
import { validateReadingQuestions } from '../../reading/reading-question-schema';

const quest: QuestDetail = {
  id: 42, version: '≤1.4.0', type: 'AQ', title: { en: 'A meeting', zh: '会面' },
  description: { en: '', zh: '' }, stepCount: 0, steps: [], wordCount: 0, vocabulary: [], qualityWarnings: [],
  dialogueCount: 12,
  dialogue: Array.from({ length: 12 }, (_, i) => ({
    id: 'line-' + i, talkId: 1, role: { en: 'Guide', zh: '向导' }, fallbackRole: '',
    text: { en: i === 11 ? '  ' : 'Meet me at the bridge.', zh: '在桥边见。' },
  })),
};

const questions = [4, 4, 4, 6, 7, 8].map((difficultyLevel, i) => ({
  id: 'q' + (i + 1), difficultyLevel,
  question: { en: 'Where will they meet?', zh: '他们将在哪里见面？' },
  expectedAnswer: { en: 'At the bridge.', zh: '桥边。' },
  evidenceDialogIds: ['line-' + i],
}));
const record = {
  schemaVersion: 2, questId: quest.id, version: quest.version, title: quest.title.en,
  dialogueCount: quest.dialogue.length, questions,
};

test('returns six ordered bilingual questions with three basic and three advanced levels', () => {
  expect(validateReadingQuestions(record, quest)).toEqual(questions);
});

test.each([
  { questId: 43 }, { version: '1.5.0' }, { dialogueCount: 11 }, { questions: questions.slice(0, 5) },
])('rejects mismatched quest data or question count (case %#)', patch => {
  expect(() => validateReadingQuestions({ ...record, ...patch }, quest)).toThrow(/quest 42/);
});

test.each([
  { index: 0, patch: { evidenceDialogIds: [] } },
  { index: 0, patch: { evidenceDialogIds: ['line-0', 'line-0'] } },
  { index: 0, patch: { evidenceDialogIds: ['line-0', 'unknown'] } },
  { index: 0, patch: { evidenceDialogIds: ['line-11'] } },
  { index: 1, patch: { id: 'q1' } },
  { index: 2, patch: { difficultyLevel: 6 } },
  { index: 3, patch: { difficultyLevel: 5 } },
  { index: 4, patch: { question: { en: 'Where?', zh: '  ' } } },
  { index: 5, patch: { expectedAnswer: { zh: '桥边。' } } },
])('rejects invalid fields in question set (case $#) at index $index', ({ index, patch }) => {
  const items = questions.map((item, i) => i === index ? { ...item, ...patch } : item);
  expect(() => validateReadingQuestions({ ...record, questions: items }, quest)).toThrow('question ' + (index + 1));
});
