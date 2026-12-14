import type { QuestDetail } from '../../types/genshin';
import { adjacentQuestSentence, questSentenceAt, type QuestSentencePosition } from '../quest-sentence';

jest.mock('@react-native-async-storage/async-storage', () => ({}));

const detail = {
  id: 42, title: { zh: '任务', en: 'Quest' }, version: '1.0',
  dialogue: ['First', '', 'Unvoiced', 'Last'].map((en, index) => ({
    id: 'line' + index, text: { en, zh: '', ja: index === 3 ? '最後' : '' },
    dialogId: [51, 52, undefined, 54][index],
  })),
  steps: [{ id: 1, text: { en: 'Step', zh: '' } }],
} as unknown as QuestDetail;
const first: QuestSentencePosition = { questId: 42, section: 'dialogue', presentation: 'en', index: 0, initialWordOffset: 2 };

test('move in reader order without skipping unvoiced lines or carrying the previous selection', () => {
  expect(adjacentQuestSentence(detail, first, -1)).toBeNull();
  const middle = adjacentQuestSentence(detail, first, 1)!;
  expect(middle.index).toBe(2);
  expect(questSentenceAt(detail, middle)).toMatchObject({
    en: 'Unvoiced', initialWordOffset: undefined, quest: { itemId: 'line2', dialogId: null },
  });
  const last = adjacentQuestSentence(detail, middle, 1)!;
  expect(questSentenceAt(detail, last)?.quest).toMatchObject({ itemId: 'line3', dialogId: 54 });
  expect(adjacentQuestSentence(detail, last, 1)).toBeNull();
  expect(adjacentQuestSentence(detail, last, -1)).toEqual(middle);
  expect(adjacentQuestSentence(detail, middle, -1)?.index).toBe(0);
});

test('only consider text in the active presentation and never cross task or section boundaries', () => {
  expect(adjacentQuestSentence(detail, { ...first, presentation: 'ja' }, 1)?.index).toBe(3);
  for (const direction of [-1, 1] as const) {
    expect(adjacentQuestSentence({ ...detail, dialogue: detail.dialogue.slice(0, 1) }, first, direction)).toBeNull();
    expect(adjacentQuestSentence(detail, { ...first, section: 'steps' }, direction)).toBeNull();
    expect(adjacentQuestSentence(detail, { ...first, questId: 43 }, direction)).toBeNull();
  }
});
