import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { parseReadingLocation } from '../../../shared/reading-library';
import { finishReadingImport, parseReadingText } from '../reading-material';
import { readingSamples } from '../reading-material-samples';
import { storyPreview } from '../reading-story-preview';
import {
  deletePrivateMaterial, getReadingUserId, importReadingMaterial, listShelf, makeReadingExample,
  getBookVocabulary, getReadingExamples, listReadingMarks, setPreferredReadingExample, setReadingSaved, saveReadingWords, getParagraphMarks,
  hasArchivedSampleData, readChapter, readingLocation, setReadingPosition, starMaterial, subscribeReadingLibrary,
} from '../reading-library';

// Only replace the platform adapter. Execute the real schema, JSON batches, indexes and transactions.
const sqlite = new DatabaseSync(':memory:');
const mockDatabase = {
  execAsync: async (sql: string) => sqlite.exec(sql),
  runAsync: async (sql: string, ...values: SQLInputValue[]) => sqlite.prepare(sql).run(...values),
  getFirstAsync: async (sql: string, ...values: SQLInputValue[]) => sqlite.prepare(sql).get(...values) ?? null,
  getAllAsync: async (sql: string, ...values: SQLInputValue[]) => sqlite.prepare(sql).all(...values),
};
let mockUser: { id: string } | null = null;
jest.mock('../api', () => ({ getStoredUser: async () => mockUser }));
jest.mock('../web-sqlite', () => ({ openAppDatabaseAsync: async () => mockDatabase }));
jest.mock('../sqlite-transaction', () => ({
  withPlatformTransactionAsync: async (db: typeof mockDatabase, operation: (db: typeof mockDatabase) => Promise<void>) => {
    await db.execAsync('BEGIN IMMEDIATE');
    try {
      await operation(db);
      await db.execAsync('COMMIT');
    } catch (error) {
      await db.execAsync('ROLLBACK');
      throw error;
    }
  },
}));
afterAll(() => sqlite.close());

const entry = finishReadingImport(parseReadingText(
  '## Day one\nI walked on the pavement.\t我走在人行道上。\n一场阵雨。\n## Day two\nThe pavement was wet.\nA second pavement.',
), 'Weather', 'Alex');
const id = entry.material.id;

test('the licensed story stays opt-in and importing its words is optional', async () => {
  const { indexed, words } = storyPreview;
  const { id, revision, chapters, credit } = indexed.material;
  const account = 'story-reader';
  expect((await listShelf(account)).some(book => book.id === id)).toBe(false);
  await importReadingMaterial(account, { ...indexed, readingWords: words });
  const book = (await listShelf(account)).find(item => item.id === id)!;
  expect(book.credit).toEqual(credit);
  expect(book.license).toBe('CC BY 3.0');
  const chapter = await readChapter(account, book, { materialId: id, chapterId: chapters[0].id, revision, paragraphIndex: 0 });
  expect(chapter.paragraphs).toEqual(chapters[0].paragraphs);
  expect(chapter.paragraphs).toHaveLength(8);
  const hits = (await getReadingExamples(account, 'change')).filter(ex => ex.materialId === id);
  expect(hits).toHaveLength(3);
  expect(hits.every(ex => ex.zh && ex.en.includes('change'))).toBe(true);
  const planned = () => sqlite.prepare('SELECT word FROM reading_plan WHERE account=? AND book=?').all(account, id);
  expect(planned()).toHaveLength(3);
  await expect(importReadingMaterial(account, indexed)).rejects.toThrow('已导入');
  await deletePrivateMaterial(account, id);
  await importReadingMaterial(account, indexed);
  expect(planned()).toHaveLength(0);
});

test('imports checked web references and study words atomically', async () => {
  const account = 'browser';
  const source = structuredClone(entry);
  source.material.chapters[0].url = 'https://example.org/article';
  await expect(importReadingMaterial(account, { ...source, readingWords: ['missingterm'] })).rejects.toThrow('不匹配');
  await importReadingMaterial(account, { ...source, readingWords: ['pavement'] });
  expect((await listShelf(account))[0].chapters[0].url).toBe('https://example.org/article');
  expect(sqlite.prepare('SELECT word,state FROM reading_plan WHERE account=?').all(account))
    .toEqual([{word:'pavement', state:'study'}]);
  source.material.chapters[0].url = 'javascript:alert(1)';
  await expect(importReadingMaterial('other-web-user', source)).rejects.toThrow('网址无效');
});
const location = { materialId: id, revision: entry.material.revision, chapterId: entry.material.chapters[1].id, paragraphIndex: 1 };

async function addBook(account: string) {
  await importReadingMaterial(account, entry);
  const book = (await listShelf(account)).find(item => item.id === id);
  if (!book) throw new Error('Import did not reach the shelf.');
  return book;
}

test('login is required and shared samples need no per-user import', async () => {
  await expect(getReadingUserId()).rejects.toThrow('登录');
  mockUser = { id: 'sample-reader' };
  const account = await getReadingUserId();
  expect(account).toBe('sample-reader');
  await expect(listShelf('  ')).rejects.toThrow('账号');
  const shelf = await listShelf(account);
  expect(shelf).toHaveLength(readingSamples.length);
  const sample = shelf[0];
  const anchor = { materialId: sample.id, revision: sample.revision, chapterId: sample.chapters[0].id, paragraphIndex: 0 };
  expect(await readChapter(account, sample, anchor)).toEqual(readingSamples[0].material.chapters[0]);
  expect(() => deletePrivateMaterial(account, sample.id)).toThrow('个人');
  await expect(importReadingMaterial(account, readingSamples[0])).rejects.toThrow('编号');
});

test('a batch is all-or-nothing and repeated saves preserve the main example', async () => {
  const account = 'batch';
  const book = await addBook(account);
  const p = entry.material.chapters[1].paragraphs[1];
  const example = makeReadingExample(book,location,p,'pavement');
  await expect(saveReadingWords(account,example,['second','invalid'])).rejects.toThrow('不一致');
  expect((await getParagraphMarks(account,location)).size).toEqual(0);
  await setPreferredReadingExample(account,example,true);
  await saveReadingWords(account,example,['second','pavement']);
  expect(await getParagraphMarks(account,location)).toEqual(new Map([['second',false],['pavement',true]]));
});

test('a revised sample starts from the new text and keeps old references without blocking private books or paging', async () => {
  const account = 'sample-upgrade';
  const imported = await addBook(account);
  const [personal] = await getReadingExamples(account, 'pavement');
  await setReadingSaved(account, personal, true);
  const [sample] = await getReadingExamples(account, 'abstract');
  await starMaterial(account, sample.materialId, true);
  await setPreferredReadingExample(account, sample, true);
  const previous = { materialId: sample.materialId, revision: 'previous', chapterId: 'no-longer-shipped', paragraphIndex: 200 };
  sqlite.prepare('UPDATE shelf SET position=? WHERE account=? AND book=?').run(JSON.stringify(previous), account, sample.materialId);
  sqlite.prepare("UPDATE marks SET revision=?, chapter=?, pos=?, ref=? WHERE account=? AND book=?")
    .run(previous.revision, previous.chapterId, previous.paragraphIndex, previous.materialId + '/previous/no-longer-shipped/200', account, sample.materialId);
  const shelf = await listShelf(account);
  const revised = shelf.find(book => book.id === sample.materialId)!;
  expect(revised).toMatchObject({ sampleUpdated: true, starred: true });
  expect(revised.position).toBeUndefined();
  expect(await readChapter(account, imported, location)).toEqual(entry.material.chapters[1]);
  expect(await hasArchivedSampleData(account)).toBe(true);
  expect(await hasArchivedSampleData('different-account')).toBe(false);
  expect(await listReadingMarks(account, 1)).toMatchObject([{ id: personal.id }]);
  expect(await listReadingMarks(account, 1, 1)).toEqual([]);
  expect((await getReadingExamples(account, 'abstract'))[0]).toMatchObject({ id: sample.id, preferred: false, saved: false });
  const start = { materialId: revised.id, revision: revised.revision, chapterId: revised.chapters[0].id, paragraphIndex: 0 };
  await readChapter(account, revised, start);
  await setReadingPosition(account, revised, start);
  expect((await listShelf(account)).find(book => book.id === revised.id)?.position).toEqual(start);
  expect(sqlite.prepare('SELECT revision,preferred FROM marks WHERE account=? AND book=?').get(account, revised.id))
    .toEqual({ revision: 'previous', preferred: 1 });
});

test('a removed sample is explicitly reported and never blocks other excerpts', async () => {
  const account = 'sample-unavailable';
  const [sample] = await getReadingExamples(account, 'abstract');
  await starMaterial(account, sample.materialId, true);
  sqlite.prepare("UPDATE shelf SET book='sample-unavailable' WHERE account=?").run(account);
  expect(await hasArchivedSampleData(account)).toBe(true);
  await setReadingSaved(account, sample, true);
  sqlite.prepare("UPDATE marks SET book='sample-unavailable' WHERE account=?").run(account);
  expect(await listReadingMarks(account)).toEqual([]);
  expect(await listShelf(account)).toHaveLength(readingSamples.length);
  expect(sqlite.prepare('SELECT count(*) n FROM marks WHERE account=?').get(account)?.n).toBe(1);
});

test('sample revision compatibility never hides a corrupt current bookmark or a stale private book', async () => {
  for (const sample of [true, false]) {
    const account = 'invalid-position-' + sample;
    const book = sample ? (await listShelf(account))[0] : await addBook(account);
    const invalid = { materialId: book.id, revision: sample ? book.revision : 'previous', chapterId: 'wrong', paragraphIndex: 0 };
    sqlite.prepare('INSERT INTO shelf(account,book,position) VALUES (?,?,?)').run(account, book.id, JSON.stringify(invalid));
    await expect(listShelf(account)).rejects.toThrow('版本');
  }
});

test('duplicate import preserves exact chapter position, star and chapter text', async () => {
  const account = 'bookmark';
  const book = await addBook(account);
  expect(book.chapters.map(c => c.count)).toEqual([2, 2]);
  await starMaterial(account, id, true);
  await setReadingPosition(account, book, location);
  const before = (await listShelf(account))[0];
  expect(before).toMatchObject({ id, position: location, starred: true });
  await expect(importReadingMaterial(account, entry)).rejects.toThrow('已导入');
  expect((await listShelf(account))[0]).toEqual(before);
  expect(parseReadingLocation(readingLocation(location).params)).toEqual(location);
  expect(await readChapter(account, book, location)).toEqual(entry.material.chapters[1]);
  await expect(readChapter(account, book, { ...location, revision: 'old' })).rejects.toThrow('版本');
  await expect(readChapter(account, book, { ...location, paragraphIndex: 2 })).rejects.toThrow('定位');
  expect(() => makeReadingExample(book, location, { en: 'The sky.' }, 'pavement')).toThrow('不匹配');
});

test('a failed import rolls back metadata, paragraphs and index, then can be retried', async () => {
  const account = 'retry';
  const listener = jest.fn();
  const unsubscribe = subscribeReadingLibrary(listener);
  try {
    await expect(importReadingMaterial(account, { material: entry.material, index: { pavement: [[0, 99]] } })).rejects.toThrow('越界');
    expect(listener).not.toHaveBeenCalled();
    expect((await listShelf(account)).some(book => book.id === id)).toBe(false);
    await addBook(account);
    expect(listener).toHaveBeenCalledTimes(1);
  } finally {
    unsubscribe();
  }
});

test('imports across paragraph and vocabulary batch limits do not drop tail rows', async () => {
  const account = 'batches';
  const lines = Array.from({ length: 501 }, (_, i) => 'Walk on the wet pavement. ' + i);
  const value = finishReadingImport(parseReadingText(lines.join('\n')), 'Long walk');
  await importReadingMaterial(account, value);
  const book = (await listShelf(account))[0];
  const chapter = await readChapter(account, book, {
    materialId: book.id, revision: book.revision, chapterId: book.chapters[0].id, paragraphIndex: 500,
  });
  expect(chapter.paragraphs.map(p => p.en)).toEqual(lines);
  const count = sqlite.prepare('SELECT COUNT(*) AS n FROM locations WHERE account=? AND book=?').get(account, book.id);
  expect(count?.n).toBe(Object.values(value.index).flat().length);
});

test('two accounts can use the same book without sharing its text, shelf or deletion state', async () => {
  const [first, second] = ['alice', 'bob'];
  const a = await addBook(first);
  await setReadingPosition(first, a, location);
  await starMaterial(first, id, true);
  expect(await listShelf(second)).toHaveLength(readingSamples.length);
  await expect(readChapter(second, a, location)).rejects.toThrow();
  const b = await addBook(second);
  expect(b.position).toBeUndefined();
  expect(b.starred).toBe(false);
  await deletePrivateMaterial(first, id);
  expect(await listShelf(first)).toHaveLength(readingSamples.length);
  await expect(readChapter(first, a, location)).rejects.toThrow();
  expect(await readChapter(second, b, location)).toEqual(entry.material.chapters[1]);
  const clean = await addBook(first);
  expect(clean.position).toBeUndefined();
  expect(clean.starred).toBe(false);
});

test('one preferred example per word survives saving, switching and failed stale replacements', async () => {
  const account = 'examples';
  const book = await addBook(account);
  const examples = await getReadingExamples(account, 'Pavement');
  const mine = examples.filter(e => e.materialId === id);
  expect(mine).toHaveLength(3);
  expect(new Set(mine.map(e => e.id)).size).toBe(3);
  const [a, b] = mine;
  await setReadingSaved(account, a, true);
  await setPreferredReadingExample(account, a, true);
  await setReadingSaved(account, a, true);
  expect(await listReadingMarks(account)).toMatchObject([{ id: a.id, saved: true, preferred: true }]);
  await setPreferredReadingExample(account, b, true);
  expect((await getReadingExamples(account, 'pavement'))[0]).toMatchObject({ id: b.id, preferred: true });
  await expect(setPreferredReadingExample(account, { ...a, en: a.en + ' changed' }, true)).rejects.toThrow('变化');
  await expect(setPreferredReadingExample('other-reader', a, true)).rejects.toThrow();
  const marks = await listReadingMarks(account);
  expect(marks).toHaveLength(2);
  expect(marks.filter(mark => mark.preferred).map(mark => mark.id)).toEqual([b.id]);
  expect(await listReadingMarks(account, 1, 1)).toEqual(marks.slice(1));
  await setPreferredReadingExample(account, b, false);
  expect((await listReadingMarks(account)).every(mark => mark.saved && !mark.preferred)).toBe(true);
  await setReadingSaved(account, a, false);
  expect(await listReadingMarks(account)).toMatchObject([{ id: b.id }]);
  const vocabulary = await getBookVocabulary(account, book);
  expect(vocabulary.find(v => v.word === 'pavement')).toMatchObject({
    paragraphs: 3, anchor: { chapterId: book.chapters[0].id, paragraphIndex: 0 },
  });
  await deletePrivateMaterial(account, id);
  await expect(getBookVocabulary(account, book)).rejects.toThrow('素材版本');
  expect(await listReadingMarks(account)).toEqual([]);
  expect((await getReadingExamples(account, 'pavement')).some(e => e.materialId === id)).toBe(false);
});

test('paragraph bookmarks including untranslated Chinese stay separate from pinned word examples', async () => {
  const account = 'paragraphs';
  const book = await addBook(account);
  const first = entry.material.chapters[0];
  const plain = makeReadingExample(book, { ...location, chapterId: first.id }, first.paragraphs[1]);
  await setReadingSaved(account, plain, true);
  await expect(setPreferredReadingExample(account, plain, true)).rejects.toThrow('单词');
  const [sample] = await getReadingExamples(account, 'abstract');
  expect(sample.materialId).toMatch(/^sample-/);
  await setPreferredReadingExample(account, sample, true);
  expect(await listReadingMarks(account)).toEqual(expect.arrayContaining([
    expect.objectContaining({ word: '', en: '', zh: '一场阵雨。', preferred: false }),
    expect.objectContaining({ word: 'abstract', id: sample.id, preferred: true }),
  ]));
  expect(await listReadingMarks('anonymous-reader')).toEqual([]);
  await deletePrivateMaterial(account, id);
  expect(await listReadingMarks(account)).toMatchObject([{ id: sample.id, preferred: true }]);
});

test('chapter 2 precedes chapter 10 in the per-book vocabulary index', async () => {
  const account = 'chapters';
  const text = Array.from({ length: 10 }, (_, i) => '## Chapter ' + (i + 1) + '\n' + (i === 1 || i === 9 ? 'Pavement.' : 'Tree.')).join('\n');
  const item = finishReadingImport(parseReadingText(text), 'Ten chapters');
  await importReadingMaterial(account, item);
  const [book] = await listShelf(account);
  const hit = (await getBookVocabulary(account, book)).find(v => v.word === 'pavement');
  expect(hit?.anchor.chapterId).toBe(book.chapters[1].id);
  expect((await readChapter(account, book, hit!.anchor)).title).toBe('Chapter 2');
});
