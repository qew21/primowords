import { nextPersonalReview, type PersonalCard, type PersonalRating } from './personal-deck';

const DB_NAME = 'primowords-private-decks';
const READINGS = 'reading-cards';
// The due index puts scheduled cards first, unseen cards last in original order.
const NEW = Number.MAX_SAFE_INTEGER;
type Deck = { user: string; id: string; name: string; created: number; total: number };
type Entry = { user: string; deck: string; position: number; due: number; card: PersonalCard };
export type PersonalQueue = {
  deck: Deck;
  fresh: number;
  due: number;
  next?: number;
  card?: PersonalCard;
  media: Blob[];
};

function openPrivateDatabase() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    if (!globalThis.indexedDB) throw new Error('浏览器未启用本地数据库，请允许本站存储数据。');
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      db.createObjectStore('decks', { keyPath: ['user', 'id'] }).createIndex('owner', 'user');
      db.createObjectStore('cards', { keyPath: ['user', 'deck', 'card.id'] })
        .createIndex('schedule', ['user', 'deck', 'due', 'position']);
      db.createObjectStore('media');
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('请关闭旧版页面后重新打开个人牌组。'));
    request.onsuccess = () => resolve(request.result);
  });
}

function read<T>(query: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    query.onsuccess = () => resolve(query.result);
    query.onerror = () => reject(query.error);
  });
}

async function usingDecks<T>(user: string, mode: IDBTransactionMode, action: (decks: IDBObjectStore, cards: IDBObjectStore, media: IDBObjectStore) => Promise<T>) {
  if (!user?.trim()) throw new Error('请先登录，再打开本机个人牌组。');
  const db = await openPrivateDatabase();
  try {
    const tx = db.transaction(['decks', 'cards', 'media'], mode);
    const committed = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error('本机数据库写入中断，请重试。'));
    });
    try {
      const result = await action(tx.objectStore('decks'), tx.objectStore('cards'), tx.objectStore('media'));
      await committed;
      return result;
    } catch (error) {
      if (!tx.error) {
        try { tx.abort(); } catch (failure) {
          if (!(failure instanceof DOMException && failure.name === 'InvalidStateError')) throw failure;
        }
      }
      await committed.catch(() => undefined);
      if (error instanceof DOMException && error.name === 'QuotaExceededError') throw new Error('浏览器空间不足，请释放空间或取消导入媒体后重试。');
      throw error;
    }
  } finally {
    db.close();
  }
}

export function personalDecks(user: string): Promise<Deck[]> {
  return usingDecks(user, 'readonly', async decks => {
    const all: Deck[] = await read(decks.index('owner').getAll(user));
    return all.sort((a, b) => b.created - a.created);
  });
}

export function savePersonalDeck(user: string, id: string, name: string, cards: PersonalCard[], media: Map<string, Blob>) {
  return usingDecks(user, 'readwrite', async (decks, entries, files) => {
    if (!id || id === READINGS || !name.trim() || !cards.length) throw new Error('请填写牌组名称并选择有效的卡片文件。');
    if (await read(decks.getKey([user, id]))) throw new Error('此文件已导入，原有卡片与进度已保留。');
    const deck: Deck = { user, id, name: name.trim(), total: cards.length, created: Date.now() };
    decks.add(deck);
    // All rows and media commit together. A failed add aborts the whole transaction.
    cards.forEach((card, position) => entries.add({ user, deck: id, position, due: NEW, card } satisfies Entry));
    media.forEach((blob, filename) => files.add(blob, [user, id, filename]));
    return deck;
  });
}

export function addReadingCard(userId: string, input: {
  word: string; definition: string; example?: string; translation?: string; source?: string; sourceId?: string;
}): Promise<'added' | 'existing'> {
  return usingDecks(userId, 'readwrite', async (decks, cards) => {
    const front = input.word.trim(), back = input.definition.trim();
    if (!front || !back) throw new Error('请填写单词及释义后再制卡。');
    const id = JSON.stringify([front.toLowerCase(), input.sourceId || input.example || back]);
    if (await read(cards.getKey([userId, READINGS, id]))) return 'existing' as const;
    const deck: Deck = await read(decks.get([userId, READINGS])) ?? {
      user: userId, id: READINGS, name: '阅读生词', total: 0, created: Date.now(),
    };
    const card: PersonalCard = {
      id, front, back, example: input.example?.trim() ?? '', translation: input.translation?.trim() ?? '',
      tags: input.source, files: [],
    };
    cards.add({ user: userId, deck: READINGS, position: deck.total, due: NEW, card } satisfies Entry);
    decks.put({ ...deck, total: deck.total + 1 });
    return 'added' as const;
  });
}

export function removePersonalDeck(user: string, deck: Deck) {
  return usingDecks(user, 'readwrite', async (decks, cards, media) => {
    const current: Deck | undefined = await read(decks.get([user, deck.id]));
    if (deck.user !== user || current?.created !== deck.created || current.total !== deck.total) throw new Error('牌组已变化，请刷新后再删除。');
    const range = IDBKeyRange.bound([user, deck.id], [user, deck.id, []]);
    cards.delete(range);
    media.delete(range);
    decks.delete([user, deck.id]);
  });
}

export function personalQueue(user: string, id: string, now = Date.now()): Promise<PersonalQueue> {
  return usingDecks(user, 'readonly', async (decks, cards, media) => {
    const schedule = cards.index('schedule');
    const range = (from: number, to: number) => IDBKeyRange.bound([user, id, from], [user, id, to, NEW]);
    const deck: Deck | undefined = await read(decks.get([user, id]));
    if (!deck) throw new Error('牌组已删除，请返回个人牌组。');
    const fresh = await read(schedule.count(range(NEW, NEW)));
    const due = await read(schedule.count(range(0, now)));
    const entry: Entry | undefined = await read(schedule.get(due || !fresh ? range(0, NEW) : range(NEW, NEW)));
    if (!entry || !entry.card?.front || !entry.card.back) throw new Error('无法读取本机牌组内容，请检查本站存储。');
    if (!fresh && !due) return { deck, fresh, due, next: entry.due, media: [] };
    const blobs: Blob[] = await Promise.all(entry.card.files.map(name => read(media.get([user, id, name]))));
    if (blobs.some(blob => !(blob instanceof Blob))) throw new Error('本机牌组媒体缺失，请检查本站存储。');
    return { deck, fresh, due, card: entry.card, media: blobs };
  });
}

export function ratePersonalCard(user: string, queue: PersonalQueue, rating: PersonalRating, now = Date.now()) {
  return usingDecks(user, 'readwrite', async (decks, cards) => {
    const { card, deck } = queue;
    if (!card || user !== deck.user) throw new Error('当前账号没有可评分的卡片。');
    const current: Deck | undefined = await read(decks.get([user, deck.id]));
    const entry: Entry | undefined = await read(cards.get([user, deck.id, card.id]));
    if (current?.created !== deck.created || !entry || entry.card.schedule?.reviewCount !== card.schedule?.reviewCount) {
      throw new Error('这张卡已在其他页面更新，请刷新后再试。');
    }
    const schedule = nextPersonalReview(card, rating, now);
    cards.put({ ...entry, due: schedule.nextReviewMs, card: { ...entry.card, schedule } });
  });
}
