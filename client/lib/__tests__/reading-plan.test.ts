import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { ReadingPlan } from '../../components/ReadingPlan';
import { deletePrivateMaterial, getBookVocabulary, importReadingMaterial, listShelf, type BookInfo } from '../reading-library';
import { finishReadingImport, parseReadingText } from '../reading-material';
import {
  filterReadingWords, prepareReadingPlan, readReadingPlan, readReadingPlans, readingPlanSummary,
  setReadingWordStatus, subscribeReadingPlan,
} from '../reading-plan';

const sqlite = new DatabaseSync(':memory:');
const mockDb = {
  execAsync: async (sql: string) => sqlite.exec(sql),
  runAsync: async (sql: string, ...values: SQLInputValue[]) => sqlite.prepare(sql).run(...values),
  getFirstAsync: async (sql: string, ...values: SQLInputValue[]) => sqlite.prepare(sql).get(...values) ?? null,
  getAllAsync: jest.fn(async (sql: string, ...values: SQLInputValue[]) => sqlite.prepare(sql).all(...values)),
};
jest.mock('../api', () => ({}));
jest.mock('../web-sqlite', () => ({ openAppDatabaseAsync: async () => mockDb }));
jest.mock('../sqlite-transaction', () => ({
  withPlatformTransactionAsync: (db: typeof mockDb, op: (db: typeof mockDb) => Promise<void>) => op(db),
}));
jest.mock('../web-content-study-data', () => ({ initializeWebContentStudyData: jest.fn() }));
jest.mock('../sentence-tools', () => ({ lookupSentenceWord: () => ({ definition: '地图' }) }));
jest.mock('../../components/AppThemeProvider', () => ({ useAppTheme: () => ({ colors: {} }), useThemeStyles: () => ({}) }));
jest.mock('../../components/ReaderControlIcon', () => ({ ReaderControlIcon: () => null }));
jest.mock('react-native', () => ({
  Platform: { OS: 'web' }, View: 'View', Text: 'Text', TextInput: 'TextInput', ScrollView: 'ScrollView',
  Pressable: 'Pressable', ActivityIndicator: 'ActivityIndicator', StyleSheet: { create: (styles: unknown) => styles },
  FlatList: ({ data, renderItem, keyExtractor, ListHeaderComponent, ListEmptyComponent }: any) => {
    const react = jest.requireActual<typeof import('react')>('react');
    return react.createElement('View', null, ListHeaderComponent, data.length
      ? data.map((item: unknown) => react.cloneElement(renderItem({ item }), { key: keyExtractor(item) })) : ListEmptyComponent);
  },
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterAll(() => sqlite.close());

const entry = finishReadingImport(parseReadingText('Zoo zoo. Map.\nZoo. Constructor.\n中文。'), 'Reading plan');
async function add(account: string): Promise<BookInfo> {
  await importReadingMaterial(account, entry);
  return (await listShelf(account)).find(book => book.id === entry.material.id)!;
}

test('counts distinct paragraphs, filters and prioritizes explicit study marks over unmarked entries', async () => {
  const book = await add('planning');
  await setReadingWordStatus('planning', book, 'map', 'study');
  await setReadingWordStatus('planning', book, 'constructor', 'known');
  const rows = await getBookVocabulary('planning', book);
  const plan = prepareReadingPlan(rows, await readReadingPlan('planning', book));
  const stats = readingPlanSummary(plan.frequency, plan.marks);
  expect(stats).toMatchObject({ total: 3, known: 1, study: 1, coverage: 33 });
  expect(stats.practice.map(item => item.word)).toEqual(['map', 'zoo']);
  expect(plan.alphabetical.map(item => item.word)).toEqual(['constructor', 'map', 'zoo']);
  expect(filterReadingWords(plan.frequency, plan.marks, 'frequent', '')).toMatchObject([{ word: 'zoo', paragraphs: 2 }]);
  expect(filterReadingWords(plan.frequency, plan.marks, 'unmarked', ' ZO ')).toMatchObject([{ word: 'zoo' }]);
  expect(filterReadingWords(plan.frequency, plan.marks, 'study', 'map')).toMatchObject([{ word: 'map' }]);
  expect(readingPlanSummary([], {}).coverage).toBeNull();
});

test('isolates books, revisions and users and reads the whole shelf in a single query', async () => {
  const book = await add('first');
  await add('second');
  const all = await listShelf('first');
  const sample = all.find(item => item.id.startsWith('sample-'))!;
  const sampleWord = (await getBookVocabulary('first', sample))[0].word;
  const notify = jest.fn();
  const stop = subscribeReadingPlan(notify);
  await setReadingWordStatus('first', book, 'map', 'known');
  await setReadingWordStatus('first', sample, sampleWord, 'study');
  stop();
  expect(notify).toHaveBeenCalledTimes(2);
  mockDb.getAllAsync.mockClear();
  const plans = await readReadingPlans('first', all);
  expect(mockDb.getAllAsync).toHaveBeenCalledTimes(1);
  expect(plans.get(book.id)).toMatchObject({ map: 'known' });
  expect(plans.get(sample.id)?.[sampleWord]).toBe('study');
  expect(await readReadingPlan('second', book)).toEqual({});
  const old = { ...book, revision: 'old' };
  expect(await readReadingPlan('first', old)).toEqual({});
  await expect(setReadingWordStatus('first', old, 'map', 'study')).rejects.toThrow('不一致');
  await expect(setReadingWordStatus('first', book, 'absent', 'known')).rejects.toThrow('不一致');
  await setReadingWordStatus('first', book, 'map', null);
  expect(await readReadingPlan('first', book)).toEqual({});
  await setReadingWordStatus('first', book, 'zoo', 'study');
  await deletePrivateMaterial('first', book.id);
  expect(await readReadingPlan('first', await add('first'))).toEqual({});
});

test('a failed write never changes coverage and invalid persisted states are surfaced', async () => {
  const book = await add('invalid');
  await setReadingWordStatus('invalid', book, 'map', 'study');
  sqlite.exec("CREATE TRIGGER reject_status BEFORE INSERT ON reading_plan BEGIN SELECT RAISE(FAIL, 'disk full'); END");
  await expect(setReadingWordStatus('invalid', book, 'map', 'known')).rejects.toThrow('disk full');
  sqlite.exec('DROP TRIGGER reject_status');
  expect(await readReadingPlan('invalid', book)).toEqual({ map: 'study' });
  sqlite.exec("UPDATE reading_plan SET state='corrupt' WHERE account='invalid'");
  await expect(readReadingPlan('invalid', book)).rejects.toThrow('不一致');
});

test('the page navigates to the indexed source, reveals a definition and records practice only in the reading plan', async () => {
  const book = await add('reader');
  const onOpen = jest.fn();
  let ui!: ReactTestRenderer;
  await act(async () => { ui = create(createElement(ReadingPlan, { account: 'reader', book, onBack: jest.fn(), onOpen })); });
  const press = (label: string) => act(async () => ui.root.findByProps({ accessibilityLabel: label }).props.onPress());
  const tap = (text: string) => act(async () => {
    const item = ui.root.find(node => node.type === 'Text' && node.props.children === text);
    await item.parent!.props.onPress();
  });
  try {
    await press('查看 map 的原文');
    expect(onOpen).toHaveBeenCalledWith({ materialId: book.id, revision: book.revision, chapterId: book.chapters[0].id, paragraphIndex: 0 }, 'map');
    await press('map，标记为待学');
    await act(async () => ui.root.find(node => node.type === 'Text' && node.props.children[0] === '练习 ').parent!.props.onPress());
    await tap('显示释义');
    expect(ui.root.findAll(node => node.props.children === '地图')).toHaveLength(1);
    await press('map，标记为已掌握');
    expect(await readReadingPlan('reader', book)).toEqual({ map: 'known' });
    await tap('返回预习词表');
    await press('map，取消已掌握');
    expect(await readReadingPlan('reader', book)).toEqual({});
  } finally {
    act(() => ui.unmount());
  }
});
