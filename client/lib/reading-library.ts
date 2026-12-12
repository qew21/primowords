import type { SQLiteDatabase } from 'expo-sqlite';
import { getStoredUser } from './api';
import { openAppDatabaseAsync } from './web-sqlite';
import { withPlatformTransactionAsync } from './sqlite-transaction';
import { readingSamples } from './reading-material-samples';
import {
  checkReadingParagraph, paragraphWords, readingAnchorKey, readingId, readingWord, readingSourceUrl,
  type IndexedMaterial, type ReadingAnchor, type ReadingChapter, type ReadingMaterial, type ReadingParagraph,
} from '../../shared/reading-library';

export type BookInfo = Omit<ReadingMaterial, 'chapters'> & {
  chapters: { id: string; title: string; count: number; url?: string }[];
};
export type ShelfEntry = BookInfo & { position?: ReadingAnchor; lastRead?: number; starred: boolean; sampleUpdated?: boolean };
export type ReadingExample = ReadingAnchor & ReadingParagraph & {
  id: string; word: string; title: string; chapterTitle: string; saved: boolean; preferred: boolean;
};
const listeners = new Set<() => void>();
export function subscribeReadingLibrary(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export async function getReadingUserId() {
  const user = await getStoredUser();
  if (!user?.id) throw new Error('请先登录，再打开本机书架。');
  return user.id;
}

export function readingLocation(example: ReadingAnchor & { word?: string }): { pathname: '/reading'; params: Record<string, string> } {
  readingAnchorKey(example);
  return { pathname: '/reading', params: {
    materialId: example.materialId, chapterId: example.chapterId, revision: example.revision,
    paragraphIndex: String(example.paragraphIndex), word: example.word ?? '',
  } };
}

function describe({ chapters, ...book }: ReadingMaterial): BookInfo {
  return { ...book, chapters: chapters.map(c => ({
    id: c.id, title: c.title, count: c.paragraphs.length,
    ...(c.url !== undefined && { url: readingSourceUrl(c.url) }),
  })) };
}
const samples = readingSamples.map(({ material }) => describe(material));
const sampleVersions = JSON.stringify(samples.map(book => [book.id, book.revision]));
const currentSamples = "SELECT json_extract(value,'$[0]'),json_extract(value,'$[1]') FROM json_each(?)";
const stale = '素材版本或定位信息已变化，请核对版本，重新导入原文件或从书架打开。';

function chapterInfo(book: BookInfo, anchor: ReadingAnchor) {
  readingAnchorKey(anchor);
  const info = book.chapters.find(c => c.id === anchor.chapterId);
  if (book.id !== anchor.materialId || book.revision !== anchor.revision || !info || anchor.paragraphIndex >= info.count) throw new Error(stale);
  return info;
}

export function makeReadingExample(book: BookInfo, anchor: ReadingAnchor, paragraph: ReadingParagraph, key = ''): ReadingExample {
  const info = chapterInfo(book, anchor);
  const word = key ? readingWord(key) : '';
  checkReadingParagraph(paragraph);
  if (word && !paragraphWords(paragraph.en).has(word)) throw new Error('所选词与原文不匹配，请重新选词。');
  return {
    materialId: book.id, revision: book.revision, chapterId: info.id, paragraphIndex: anchor.paragraphIndex,
    id: readingAnchorKey(anchor) + '/' + word, word, title: book.title, chapterTitle: info.title,
    en: paragraph.en, zh: paragraph.zh, saved: false, preferred: false,
  };
}

// Content, derived word locations and bookmarks live in a separate account-scoped DB.
// A private paragraph is never attached to a remote favorite or a study request.
let connection: Promise<SQLiteDatabase> | undefined;
async function openLibrary() {
  const db = await openAppDatabaseAsync('reading-library-v1.db');
  await db.execAsync(`
    PRAGMA synchronous=FULL;
    CREATE TABLE IF NOT EXISTS books (account TEXT, book TEXT, metadata TEXT NOT NULL, PRIMARY KEY(account, book));
    CREATE TABLE IF NOT EXISTS paragraphs (
      account TEXT, book TEXT, chapter TEXT, pos INTEGER, en TEXT NOT NULL, zh TEXT,
      PRIMARY KEY(account, book, chapter, pos)
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS locations (
      account TEXT, word TEXT, book TEXT, chapter TEXT, pos INTEGER,
      PRIMARY KEY(account, word, book, chapter, pos)
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS by_book ON locations(account, book, chapter, word);
    CREATE TABLE IF NOT EXISTS shelf (
      account TEXT, book TEXT, position TEXT, recent INTEGER, starred INTEGER DEFAULT 0,
      PRIMARY KEY(account, book)
    );
    CREATE TABLE IF NOT EXISTS marks (
      account TEXT, word TEXT, ref TEXT, book TEXT, revision TEXT, chapter TEXT, pos INTEGER,
      preferred INTEGER NOT NULL, created INTEGER NOT NULL, PRIMARY KEY(account, word, ref)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS one_preferred ON marks(account, word) WHERE preferred=1;
    CREATE INDEX IF NOT EXISTS recent_marks ON marks(account, created DESC);
    CREATE INDEX IF NOT EXISTS paragraph_marks ON marks(account,ref);
    CREATE INDEX IF NOT EXISTS sample_marks ON marks(account,book,revision);
    CREATE TABLE IF NOT EXISTS reading_plan (
      account TEXT,book TEXT,revision TEXT,word TEXT,state TEXT NOT NULL,
      PRIMARY KEY(account,book,revision,word)
    ) WITHOUT ROWID;
  `);
  return db;
}
let pending = Promise.resolve();
function run<T>(account: string, op: (db: SQLiteDatabase) => Promise<T>) {
  // Web transactions share a connection. Serialize reads too, including card lookups.
  const task = pending.then(async () => {
    if (!account.trim()) throw new Error('缺少阅读账号，请重新登录。');
    connection ??= openLibrary().catch(error => { connection = undefined; throw error; });
    return op(await connection);
  });
  pending = task.then(() => undefined, () => undefined);
  return task;
}
function write(account: string, op: (db: SQLiteDatabase) => Promise<void>) {
  return run(account, db => withPlatformTransactionAsync(db, op))
    .then(() => { for (const notify of listeners) notify(); });
}

function decodeInfo(metadata: string): BookInfo {
  const value: BookInfo = JSON.parse(metadata);
  if (!value?.id?.startsWith('private-') || !value.title || !Array.isArray(value.chapters) || !value.chapters.length
    || !value.chapters.every(c => c.title && readingId(c.id) && Number.isInteger(c.count) && c.count > 0)) throw new Error(stale);
  readingId(value.id);
  readingId(value.revision);
  return value;
}

export function importReadingMaterial(account: string, { material, index, readingWords }: IndexedMaterial) {
  return write(account, async db => {
    if (!readingId(material.id).startsWith('private-')) throw new Error('个人素材编号无效。');
    const exists = await db.getFirstAsync('SELECT 1 FROM books WHERE account=? AND book=?', account, material.id);
    if (exists) throw new Error('该作品已导入，可以直接从书架打开。');
    const info = describe(material);
    const metadata = JSON.stringify(info);
    decodeInfo(metadata);
    await db.runAsync('INSERT INTO books VALUES (?,?,?)', account, material.id, metadata);
    for (const c of material.chapters) {
      for (let offset = 0; offset < c.paragraphs.length; offset += 250) {
        const chunk = c.paragraphs.slice(offset, offset + 250).map(checkReadingParagraph);
        await db.runAsync(`INSERT INTO paragraphs SELECT ?,?,?,key+?,json_extract(value,'$.en'),json_extract(value,'$.zh')
          FROM json_each(?)`, account, material.id, c.id, offset, JSON.stringify(chunk));
      }
    }
    const insert = async () => {
      if (!batch.length) return;
      await db.runAsync(`INSERT INTO locations SELECT ?,json_extract(value,'$[0]'),?,json_extract(value,'$[1]'),
        json_extract(value,'$[2]') FROM json_each(?)`, account, material.id, JSON.stringify(batch));
      batch.length = 0;
    };
    const batch: [string, string, number][] = [];
    for (const word of Object.keys(index)) {
      readingWord(word);
      for (const [ci, pi] of index[word]) {
        const chapter = info.chapters[ci];
        if (!chapter || !Number.isInteger(pi) || pi < 0 || pi >= chapter.count) throw new Error('原文索引越界，请重新导入。');
        batch.push([word, chapter.id, pi]);
        if (batch.length === 2000) await insert();
      }
    }
    await insert();
    if (readingWords !== undefined) {
      for (const word of readingWords) {
        if (readingWord(word) !== word || !Object.hasOwn(index, word) || !index[word].length) {
          throw new Error('收藏词与正文不匹配，请核对导入内容。');
        }
      }
      await db.runAsync(`INSERT INTO reading_plan SELECT ?,?,?,value,'study' FROM json_each(?)`,
        account, material.id, material.revision, JSON.stringify(readingWords));
    }
  });
}

export function listShelf(account: string): Promise<ShelfEntry[]> {
  return run(account, async db => {
    const rows = await db.getAllAsync<{ metadata: string }>('SELECT metadata FROM books WHERE account=? ORDER BY rowid DESC', account);
    const states = await db.getAllAsync<{book:string;position:string|null;recent:number|null;starred:number}>('SELECT * FROM shelf WHERE account=?', account);
    const byId = new Map(states.map(s => [s.book, s]));
    return [...rows.map(row => decodeInfo(row.metadata)), ...samples].map<ShelfEntry>(book => {
      const state = byId.get(book.id);
      const position: ReadingAnchor | undefined = state?.position != null ? JSON.parse(state.position) : undefined;
      if (position !== undefined) {
        if (!position || position.materialId !== book.id) throw new Error(stale);
        if (book.id.startsWith('sample-') && position.revision !== book.revision) {
          // Never resolve a previous edition's paragraph offset against new text.
          readingAnchorKey(position);
          return { ...book, sampleUpdated: true, starred: state?.starred === 1 };
        }
        chapterInfo(book, position);
      }
      return { ...book, position, lastRead: state?.recent ?? undefined, starred: state?.starred === 1 };
    }).sort((a, b) => (b.lastRead ?? 0) - (a.lastRead ?? 0));
  });
}

// Only the shelf needs this notice. Keep unavailable sample references intact for
// the matching edition, without reading the full marks list on every card or route.
export function hasArchivedSampleData(account: string) {
  return run(account, async db => Boolean(await db.getFirstAsync(`
    WITH current(book,revision) AS (${currentSamples})
    SELECT 1 FROM marks WHERE account=? AND book GLOB 'sample-*' AND (book,revision) NOT IN current
    UNION ALL
    SELECT 1 FROM reading_plan WHERE account=? AND book GLOB 'sample-*' AND (book,revision) NOT IN current
    UNION ALL
    SELECT 1 FROM shelf WHERE account=? AND book GLOB 'sample-*' AND book NOT IN (SELECT book FROM current)
    LIMIT 1`, sampleVersions, account, account, account)));
}

export function setReadingPosition(account: string, book: BookInfo, anchor: ReadingAnchor) {
  chapterInfo(book, anchor);
  return run(account, async db => {
    await db.runAsync(`INSERT INTO shelf(account,book,position,recent) VALUES (?,?,?,?)
      ON CONFLICT(account,book) DO UPDATE SET position=excluded.position,recent=excluded.recent`,
      account, book.id, JSON.stringify({ materialId:book.id, revision:book.revision, chapterId:anchor.chapterId,
        paragraphIndex:anchor.paragraphIndex }), Date.now());
  });
}
export function starMaterial(account: string, id: string, value: boolean) {
  return write(account, async db => {
    await db.runAsync(`INSERT INTO shelf(account,book,starred) VALUES (?,?,?)
      ON CONFLICT(account,book) DO UPDATE SET starred=excluded.starred`, account, id, +value);
  });
}

export function deletePrivateMaterial(account: string, id: string) {
  if (!id.startsWith('private-')) throw new Error('仅可删除个人导入的作品。');
  return write(account, async db => {
    for (const table of ['marks', 'shelf', 'reading_plan', 'locations', 'paragraphs', 'books']) {
      await db.runAsync('DELETE FROM ' + table + ' WHERE account=? AND book=?', account, id);
    }
  });
}

export function readChapter(account: string, book: BookInfo, anchor: ReadingAnchor): Promise<ReadingChapter> {
  return run(account, async db => {
    const info = chapterInfo(book, anchor);
    const sample = readingSamples.find(s => s.material.id === book.id);
    if (sample) {
      const c = sample.material.chapters.find(c => c.id === info.id);
      if (!c || sample.material.revision !== anchor.revision) throw new Error(stale);
      return c;
    }
    const rows = await db.getAllAsync<{ en:string;zh:string|null }>(
      'SELECT en,zh FROM paragraphs WHERE account=? AND book=? AND chapter=? ORDER BY pos', account, book.id, info.id);
    if (rows.length !== info.count) throw new Error(stale);
    return { id:info.id, title:info.title, paragraphs:rows.map(p => checkReadingParagraph({en:p.en, zh:p.zh ?? undefined})) };
  });
}

type Mark = {
  word: string; book: string; chapter: string; revision: string; pos: number; preferred: number;
  metadata: string | null; en: string | null; zh: string | null;
};
export { run as readingQuery, write as readingWrite };
const markQuery = `SELECT m.*, b.metadata,p.en,p.zh FROM marks m
  LEFT JOIN books b ON b.account=m.account AND b.book=m.book
  LEFT JOIN paragraphs p ON p.account=m.account AND p.book=m.book AND p.chapter=m.chapter AND p.pos=m.pos
  WHERE m.account=? AND (m.book NOT GLOB 'sample-*' OR (m.book,m.revision) IN (${currentSamples}))`;

function fromLocation(row: Mark, saved = true) {
  const sample = readingSamples.find(s => s.material.id === row.book);
  const info = sample ? samples.find(s => s.id === row.book) : row.metadata ? decodeInfo(row.metadata) : null;
  const p = sample ? sample.material.chapters.find(c => c.id === row.chapter)?.paragraphs[row.pos]
    : row.en === null ? undefined : { en: row.en, zh: row.zh ?? undefined };
  if (!info || !p) throw new Error(stale);
  return {
    ...makeReadingExample(info, { materialId: row.book, revision: row.revision, chapterId: row.chapter, paragraphIndex: row.pos }, p, row.word),
    saved, preferred: Boolean(row.preferred),
  };
}

export function listReadingMarks(account: string, limit = 60, offset = 0) {
  return run(account, async db => (await db.getAllAsync<Mark>(
    markQuery + ' ORDER BY m.created DESC,m.rowid DESC LIMIT ? OFFSET ?', account, sampleVersions, limit, offset,
  )).map(row => fromLocation(row)));
}

export function getParagraphMarks(account:string, anchor:ReadingAnchor) {
  return run(account, async db => {
    const rows = await db.getAllAsync<{word:string;preferred:number}>(
      'SELECT word,preferred FROM marks WHERE account=? AND ref=?', account, readingAnchorKey(anchor));
    return new Map(rows.map(row => [row.word, Boolean(row.preferred)]));
  });
}

export function chapterBookmarks(account: string, anchor: ReadingAnchor) {
  return run(account, async db => {
    const rows = await db.getAllAsync<{pos:number}>(
      "SELECT pos FROM marks WHERE account=? AND word='' AND book=? AND revision=? AND chapter=?",
      account, anchor.materialId, anchor.revision, anchor.chapterId,
    );
    return new Set(rows.map(row => row.pos));
  });
}

export function getReadingExamples(account: string, key: string) {
  const word = readingWord(key);
  return run(account, async db => {
    const records = await db.getAllAsync<Mark>(markQuery +
      ' AND m.word=? ORDER BY m.preferred DESC,m.created DESC LIMIT 20', account, sampleVersions, word);
    const found = new Map<string, ReadingExample>();
    const add = (e: ReadingExample) => { if (!found.has(e.id) && found.size < 20) found.set(e.id, e); };
    for (const row of records) add(fromLocation(row));
    if (found.size < 20) {
      const matches = await db.getAllAsync<Mark>(`SELECT l.word,l.book,l.chapter,l.pos,0 preferred,b.metadata,
        json_extract(b.metadata,'$.revision') revision,p.en,p.zh FROM locations l
        JOIN books b ON b.account=l.account AND b.book=l.book
        LEFT JOIN paragraphs p ON p.account=l.account AND p.book=l.book AND p.chapter=l.chapter AND p.pos=l.pos
        WHERE l.account=? AND l.word=? LIMIT 20`, account, word);
      for (const match of matches) add(fromLocation(match, false));
    }
    for (const { material, index } of readingSamples) {
      if (!Object.prototype.hasOwnProperty.call(index, word)) continue;
      for (const [ci, pi] of index[word]) {
        const chapter = material.chapters[ci];
        add(fromLocation({ book:material.id, revision:material.revision, chapter:chapter.id, pos:pi, word, preferred:0,
          metadata:null, en:null, zh:null }, false));
      }
    }
    return Array.from(found.values());
  });
}

function updateMark(account: string, e: ReadingExample, action: 'save'|'remove'|'prefer'|'unpin', batch?: string[]) {
  return write(account, async db => {
    const ref = readingAnchorKey(e);
    if (!e.word && (action === 'prefer' || action === 'unpin')) throw new Error('请选择需要设置例句的单词。');
    if (action === 'remove') {
      await db.runAsync('DELETE FROM marks WHERE account=? AND word=? AND ref=?', account, e.word, ref);
      return;
    }
    if (action === 'unpin') {
      await db.runAsync('UPDATE marks SET preferred=0 WHERE account=? AND word=? AND ref=?', account, e.word, ref);
      return;
    }
    // Verify the owner, revision, word and paragraph before touching an existing pin.
    const location = await db.getFirstAsync<{metadata:string;en:string;zh:string|null}>(`
      SELECT metadata,en,zh FROM books JOIN paragraphs USING (account,book)
      WHERE account=? AND book=? AND chapter=? AND pos=?`, account, e.materialId, e.chapterId, e.paragraphIndex);
    const current = fromLocation({
      word: e.word, book:e.materialId, revision:e.revision, chapter:e.chapterId, pos:e.paragraphIndex, preferred:0,
      metadata:location?.metadata ?? null, en:location?.en ?? null, zh:location?.zh ?? null,
    });
    if (current.en !== e.en || current.zh !== e.zh || current.id !== e.id) throw new Error(stale);
    if (batch) {
      const words = paragraphWords(current.en);
      if (!batch.length || batch.length > 20 || !batch.every(word => words.has(word))) {
        throw new Error('所选单词与原文不一致，请重新选词。');
      }
      await db.runAsync(`INSERT INTO marks
        SELECT ?,value,?,?,?,?,?,0,? FROM json_each(?) WHERE true
        ON CONFLICT(account,word,ref) DO NOTHING`,
        account, ref, e.materialId, e.revision, e.chapterId, e.paragraphIndex, Date.now(), JSON.stringify(batch));
      return;
    }
    if (action === 'prefer') await db.runAsync('UPDATE marks SET preferred=0 WHERE account=? AND word=? AND preferred=1', account, e.word);
    await db.runAsync(`INSERT INTO marks VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(account,word,ref)
      DO UPDATE SET preferred=max(preferred,excluded.preferred)`,
      account, e.word, ref, e.materialId, e.revision, e.chapterId, e.paragraphIndex, +(action === 'prefer'), Date.now());
  });
}

export const saveReadingWords = (account:string, e:ReadingExample, words:string[]) => updateMark(account, e, 'save', words);
export const setPreferredReadingExample = (account:string, e:ReadingExample, prefer:boolean) => updateMark(account, e, prefer ? 'prefer' : 'unpin');
export const setReadingSaved = (account:string, e:ReadingExample, saved:boolean) => updateMark(account, e, saved ? 'save' : 'remove');

export function getBookVocabulary(account:string, book:BookInfo) {
  return run(account, async db => {
    const sample = readingSamples.find(s => s.material.id === book.id);
    const location = (word:string, paragraphs:number, chapterId:string, paragraphIndex:number) => ({
      word, paragraphs, anchor: { materialId:book.id, revision:book.revision, chapterId, paragraphIndex },
    });
    if (sample) {
      if (sample.material.revision !== book.revision) throw new Error(stale);
      return Object.entries(sample.index).map(([word, list]) => location(word,list.length,book.chapters[list[0][0]].id,list[0][1]));
    }
    const current = await db.getFirstAsync(
      "SELECT 1 FROM books WHERE account=? AND book=? AND json_extract(metadata,'$.revision')=?",
      account, book.id, book.revision,
    );
    if (!current) throw new Error(stale);
    const rows = await db.getAllAsync<{word:string;chapter:string;pos:number;total:number}>(`
      SELECT word,chapter,pos,total FROM (
        SELECT word,chapter,pos,count(*) OVER (PARTITION BY word) total,
        row_number() OVER (PARTITION BY word ORDER BY chapter,pos) n FROM locations
        WHERE account=? AND book=?
      ) WHERE n=1`, account, book.id);
    return rows.map(r => location(r.word,r.total,r.chapter,r.pos));
  });
}
