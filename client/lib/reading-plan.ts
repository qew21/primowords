import { readingId, readingWord } from '../../shared/reading-library';
import { readingQuery, readingWrite, type BookInfo, type getBookVocabulary } from './reading-library';
import { readingSamples } from './reading-material-samples';

export { subscribeReadingLibrary as subscribeReadingPlan } from './reading-library';
export type ReadingPlanState = 'study' | 'known';
export type PlanMarks = Readonly<Record<string, ReadingPlanState>>;
export type PlanWord = Awaited<ReturnType<typeof getBookVocabulary>>[number];
export type PlanFilter = 'all' | 'frequent' | 'unmarked' | ReadingPlanState;

type PlanRow = { book: string; word: string; state: ReadingPlanState };
const invalid = '阅读计划与当前书籍不一致，请从书架重新打开。';

/** A single query also serves the shelf. A book revision never inherits another revision's marks. */
export function readReadingPlans(account: string, books: readonly BookInfo[]): Promise<Map<string, PlanMarks>> {
  return readingQuery(account, async db => {
    const plans = new Map<string, Record<string, ReadingPlanState>>();
    const selected = books.map(book => {
      if (plans.has(book.id)) throw new Error(invalid);
      plans.set(book.id, Object.create(null));
      return [readingId(book.id), readingId(book.revision)];
    });
    const rows = await db.getAllAsync<PlanRow>(`
      SELECT p.book, p.word, p.state FROM json_each(?) s
      JOIN reading_plan p ON p.account=? AND p.book=json_extract(s.value,'$[0]')
        AND p.revision=json_extract(s.value,'$[1]')`, JSON.stringify(selected), account);
    for (const row of rows) {
      const plan = plans.get(row.book);
      if (!plan || readingWord(row.word) !== row.word || (row.state !== 'known' && row.state !== 'study')) {
        throw new Error(invalid);
      }
      plan[row.word] = row.state;
    }
    return plans;
  });
}

export async function readReadingPlan(account: string, book: BookInfo): Promise<PlanMarks> {
  const result = (await readReadingPlans(account, [book])).get(book.id);
  if (!result) throw new Error(invalid);
  return result;
}

export function setReadingWordStatus(account: string, book: BookInfo, raw: string, state: ReadingPlanState | null) {
  return readingWrite(account, async db => {
    const word = readingWord(raw);
    const id = readingId(book.id);
    const revision = readingId(book.revision);
    const sample = readingSamples.find(entry => entry.material.id === id);
    if (sample) {
      if (sample.material.revision !== revision || !Object.prototype.hasOwnProperty.call(sample.index, word)) throw new Error(invalid);
    } else {
      const exists = await db.getFirstAsync(`
        SELECT 1 FROM locations JOIN books USING(account,book)
        WHERE account=? AND book=? AND word=? AND json_extract(metadata,'$.revision')=?
        LIMIT 1`, account, id, word, revision);
      if (!exists) throw new Error(invalid);
    }
    if (state === null) {
      await db.runAsync('DELETE FROM reading_plan WHERE account=? AND book=? AND revision=? AND word=?',
        account, id, revision, word);
    } else {
      if (state !== 'known' && state !== 'study') throw new Error(invalid);
      await db.runAsync(`INSERT INTO reading_plan(account,book,revision,word,state) VALUES (?,?,?,?,?)
        ON CONFLICT(account,book,revision,word) DO UPDATE SET state=excluded.state`, account, id, revision, word, state);
    }
  });
}

function alphabetical(a: PlanWord, b: PlanWord) {
  return a.word < b.word ? -1 : a.word === b.word ? 0 : 1;
}

export function prepareReadingPlan(entries: PlanWord[], marks: PlanMarks) {
  const words = new Set(entries.map(entry => entry.word));
  if (words.size !== entries.length || Object.keys(marks).some(word => !words.has(word))) throw new Error(invalid);
  return {
    alphabetical: entries.slice().sort(alphabetical),
    frequency: entries.slice().sort((a, b) => b.paragraphs - a.paragraphs || alphabetical(a, b)),
    marks,
  };
}

export function filterReadingWords(entries: PlanWord[], marks: PlanMarks, filter: PlanFilter, query: string) {
  const search = query.trim().toLowerCase().replace(/’/g, "'");
  return entries.filter(({ word, paragraphs }) => {
    if (!word.includes(search)) return false;
    if (filter === 'all') return true;
    if (filter === 'frequent') return paragraphs >= 2;
    return filter === 'unmarked' ? !marks[word] : marks[word] === filter;
  });
}

// The percentage measures unique vocabulary entries, never estimated reading comprehension.
export function readingPlanSummary(frequency: PlanWord[], marks: PlanMarks) {
  const states = Object.values(marks);
  const known = states.filter(state => state === 'known').length;
  const total = frequency.length;
  const priority: PlanWord[] = [];
  const next: PlanWord[] = [];
  for (const item of frequency) {
    const state = marks[item.word];
    if (state === 'study') priority.push(item);
    else if (!state && next.length < 5) next.push(item);
    if (priority.length === 5 || (priority.length === states.length - known && next.length === 5)) break;
  }
  return {
    total, known, study: states.length - known,
    coverage: total ? Math.floor(100 * known / total) : null,
    practice: [...priority, ...next].slice(0, 5),
  };
}
