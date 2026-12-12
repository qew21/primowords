import 'fake-indexeddb/auto';
import { strToU8, zipSync } from 'fflate';
import { deserializeDatabaseAsync } from 'expo-sqlite';
import { mapPersonalCard, parseDelimitedDeck, preparePersonalCards } from '../personal-deck';
import { parsePersonalApkg } from '../personal-deck-apkg.web';
import { expandAnkiFrame, readModernMedia, verifyModernMedia } from '../personal-deck-modern';
import {
  addReadingCard, personalDecks, personalQueue, ratePersonalCard, removePersonalDeck, savePersonalDeck,
} from '../personal-deck-store';

jest.mock('expo-sqlite', () => ({ deserializeDatabaseAsync: jest.fn() }));

test('CSV/TSV supports Anki metadata, quoted rows and exported extra columns without treating card text as HTML', async () => {
  const csv = parseDelimitedDeck('\ufeffWord,Definition,Example,ExampleZh,Source\r\nbank,"河岸,岸","River\nbank",河岸,book\r\nbank,"银""行",,,news', 'cards.csv');
  const { cards } = await preparePersonalCards(csv, false);
  expect(cards).toMatchObject([
    { front: 'bank', back: '河岸,岸', example: 'River\nbank', translation: '河岸' },
    { front: 'bank', back: '银"行' },
  ]);
  expect(cards[0].id).not.toBe(cards[1].id);
  const tsv = parseDelimitedDeck('#separator:tab\n#html:true\n#columns:Front\tBack\nmoss\t<b>苔藓</b>&nbsp;&amp; <script>alert(1)</script>地衣', 'deck.txt');
  expect((await preparePersonalCards(tsv, false)).cards[0].back).toBe('苔藓 & 地衣');
  expect(() => parseDelimitedDeck('word,definition\none', 'bad.csv')).toThrow(/列数/);
  expect(() => parseDelimitedDeck('one,"two', 'bad.csv')).toThrow(/双引号/);
  await expect(preparePersonalCards(parseDelimitedDeck('hello,\n', 'bad.csv'), false)).rejects.toThrow(/背面缺少/);
});

test('explicit field mapping keeps individual cloze answers and hints', () => {
  const mapping = { front: 1, back: 0, example: -1, translation: -1 };
  const row = { id: '7', cloze: 2, fields: ['下一行', '{{c1::Open}} the {{c2::door::noun}}.'] };
  expect(mapPersonalCard(row, mapping)).toMatchObject({ front: 'Open the [noun].', back: 'door\n下一行' });
  expect(() => mapPersonalCard({ ...row, cloze: 3 }, mapping)).toThrow(/填空/);
});

test('missing text and missing audio require explicit consent before any partial import', async () => {
  const draft = {
    ...parseDelimitedDeck('one[sound:a.mp3]\t一\nnoanswer\t', 'cards.tsv'),
    hasMedia: () => false,
  };
  await expect(preparePersonalCards(draft, true)).rejects.toThrow(/尚未保存/);
  const confirm = jest.fn(() => true);
  const { cards } = await preparePersonalCards(draft, true, confirm);
  expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/1 张卡无法导入[\s\S]*a\.mp3/));
  expect(cards).toMatchObject([{ front: 'one', files: [] }]);
});

test('APKG chooses anki21 over the legacy placeholder, preserves forward/reverse card identities, tags and local media', async () => {
  const model = {
    name: 'Basic', type: 0, flds: [{ name: 'Front' }, { name: 'Back' }],
    tmpls: [{ name: 'Forward', qfmt: '{{Front}}' }, { name: 'Reverse', qfmt: '{{Back}}' }],
  };
  const closeAsync = jest.fn();
  const flds = 'map[sound:word.mp3]\x1f地图<img src="map.png">';
  jest.mocked(deserializeDatabaseAsync).mockResolvedValueOnce({
    execAsync: jest.fn(), closeAsync,
    getAllAsync: jest.fn().mockResolvedValueOnce(['notes', 'cards', 'col'].map(name => ({ name }))).mockResolvedValueOnce([
      { mid: '12', id: '9007199254740995', ord: 0, flds, tags: ' test ' },
      { mid: '12', id: '9007199254740996', ord: 1, flds },
    ]),
    getFirstAsync: jest.fn().mockResolvedValueOnce({ models: JSON.stringify({ 12: model }) }).mockResolvedValueOnce({ count: 2 }),
  } as never);
  const archive = zipSync({
    'collection.anki2': strToU8('placeholder'),
    'collection.anki21': strToU8('SQLite format 3\x00'),
    media: strToU8('{"0":"word.mp3","1":"map.png"}'),
    0: strToU8('audio'), 1: strToU8('image'),
  });
  const result = await preparePersonalCards(await parsePersonalApkg(archive), true);
  expect(result.cards).toMatchObject([
    { id: '9007199254740995', front: 'map', back: '地图', tags: 'test' },
    { id: '9007199254740996', front: '地图', back: 'map' },
  ]);
  expect(result.files.get('word.mp3')?.type).toEqual('audio/mpeg');
  expect(result.files.get('map.png')?.type).toEqual('image/png');
  expect(closeAsync).toHaveBeenCalledTimes(1);
  await expect(parsePersonalApkg(zipSync({ 'collection.anki21b': strToU8('unsupported'), 'collection.anki2': archive }))).rejects.toThrow(/支持旧版本/);
});

// Media entries from a local Anki 26.11 export with a generated 100 ms silent
// WAV and 1px PNG. The mock database returns the schema-18 columns separately.
const hex = (text: string) => Uint8Array.from(Buffer.from(text, 'hex'));
const mediaIndex = hex('28b52ffd00584902000a240a09636c6f636b2e77617610cc061a14ec4a985d9916d8f2ccd215a976f65389664837640a210a076f6e652e706e6710441a142115a1d881432165b3be8d5059cd4a2ba1c0f58e');
const sound = hex('28b52ffd00589501008402524946464403000057415645666d74201000000001000100401f000100080064617461200300008002001c71f5bf7563');
const picture = hex('28b52ffd005821020089504e470d0a1a0a0000000d4948445200000001000000010804000000b51c0c020000000b4944415478da6364f80f00010501012718e3660000000049454e44ae426082');

test('anki21b validates package metadata, reads WAL snapshots and expands Zstd media and schema-18 cloze templates', async () => {
  const closeAsync = jest.fn();
  const field = (name: string, ord: number) => ({ id: '10', name, ord });
  const flds = 'Read the {{c1::clock}}.[sound:clock.wav]\x1f时钟<img src="one.png">';
  jest.mocked(deserializeDatabaseAsync).mockResolvedValueOnce({
    execAsync: jest.fn(), closeAsync,
    getAllAsync: jest.fn()
      .mockResolvedValueOnce(['notes', 'cards', 'col', 'notetypes', 'fields', 'templates'].map(name => ({ name })))
      .mockResolvedValueOnce([{ id: '9', name: 'Basic', configHex: '' }, { id: '10', name: 'Cloze', configHex: '0801' }])
      .mockResolvedValueOnce([field('Text', 0), field('Back Extra', 1)])
      .mockResolvedValueOnce([
        { id: '9', ord: 0, name: 'Basic', configHex: '0A097B7B46726F6E747D7D' },
        { ...field('Card', 0), configHex: '0A0E7B7B636C6F7A653A546578747D7D' },
      ])
      .mockResolvedValueOnce([{ mid: '10', id: '3', ord: 0, flds, tags: 'trial' }]),
    getFirstAsync: jest.fn().mockResolvedValueOnce({ ver: 18 }).mockResolvedValueOnce({ count: 1 }),
  } as never);
  const archive = zipSync({
    meta: hex('0803'), 'collection.anki2': strToU8('placeholder'),
    'collection.anki21b': hex('28b52ffd2014a1000053514c69746520666f726d617420330010000202'),
    media: mediaIndex, 0: sound, 1: picture,
  });
  const result = await preparePersonalCards(await parsePersonalApkg(archive), true);
  const calls = jest.mocked(deserializeDatabaseAsync).mock.calls;
  const db = await jest.mocked(deserializeDatabaseAsync).mock.results.at(-1)!.value;
  // Reading raw BLOBs here aliases rows on Expo Web, unlike sqlite3.row().
  expect(db.getAllAsync).toHaveBeenCalledWith(expect.stringContaining('hex(config) AS configHex'));
  expect(db.getAllAsync).toHaveBeenCalledWith(expect.stringContaining('hex(t.config) AS configHex'));
  expect(calls.at(-1)![0].slice(18, 20)).toEqual(hex('0101'));
  expect(result.cards).toMatchObject([{ front: 'Read the […].', back: 'clock\n时钟', tags: 'trial' }]);
  expect(result.files.get('clock.wav')?.size).toBe(844);
  expect(result.files.get('one.png')?.size).toBe(68);
  expect(closeAsync).toHaveBeenCalledTimes(1);
});

test('invalid compressed frames, unknown packages and corrupt modern media fail without using the placeholder', async () => {
  expect(() => expandAnkiFrame(mediaIndex, 100)).toThrow(/超限/);
  expect(() => expandAnkiFrame(mediaIndex.slice(0, -2), 8 * 1024 ** 2)).toThrow(/损坏/);
  const metadata = readModernMedia(expandAnkiFrame(mediaIndex, 8 * 1024 ** 2));
  const corrupted = new Uint8Array(picture);
  corrupted[22] ^= 0x20;
  await expect(verifyModernMedia(corrupted, metadata.get('one.png')!)).rejects.toThrow(/校验失败/);
  await expect(parsePersonalApkg(zipSync({ meta: hex('0804'), 'collection.anki2': strToU8('placeholder') }))).rejects.toThrow(/版本/);
});

test('account-scoped import is atomic, idempotent and stores media and independent FSRS due times', async () => {
  const user = 'a', other = 'b';
  const { cards } = await preparePersonalCards(parseDelimitedDeck('light\t光\nlight\t轻', 'words.tsv'), false);
  cards[0].files = ['a.mp3'];
  const files = new Map([['a.mp3', new Blob(['sample'], { type: 'audio/mpeg' })]]);
  await expect(savePersonalDeck(user, 'bad', '坏文件', [cards[0], cards[0]], files)).rejects.toThrow();
  expect(await personalDecks(user)).toEqual([]);
  const deck = await savePersonalDeck(user, 'digest', '多义词', cards, files);
  expect(await personalDecks(other)).toEqual([]);
  await expect(personalQueue(other, deck.id)).rejects.toThrow();
  const first = await personalQueue(user, deck.id);
  expect(first.fresh).toBe(2);
  expect(await first.media[0].text()).toBe('sample');
  const now = Date.now();
  await ratePersonalCard(user, first, 'again', now);
  await expect(ratePersonalCard(user, first, 'good', now)).rejects.toThrow(/其他页面/);
  await expect(savePersonalDeck(user, 'digest', 'renamed', cards, files)).rejects.toThrow(/已导入/);
  const second = await personalQueue(user, deck.id, now);
  expect(second.card?.back).toBe('轻');
  expect((await personalQueue(user, deck.id, now + 3600000)).card?.back).toBe('光');
  await ratePersonalCard(user, second, 'easy', now);
  expect((await personalQueue(user, deck.id, now)).next).toBeGreaterThan(now);
  await removePersonalDeck(user, deck);
  expect(await personalDecks(user)).toEqual([]);
  await expect(personalQueue(user, deck.id)).rejects.toThrow();
});

test('the same word from two reading passages keeps both cards, a repeated selection is idempotent', async () => {
  const anchor = { materialId: 'private-one', revision: 'v1', chapterId: 'A', paragraphIndex: 1 };
  const card = { word: 'read', definition: '阅读', example: 'We read.', source: 'A', anchor };
  expect(await addReadingCard('reader', card)).toBe('added');
  expect(await addReadingCard('reader', card)).toBe('existing');
  const second = { ...anchor, paragraphIndex: 2 };
  expect(await addReadingCard('reader', { ...card, anchor: second })).toBe('added');
  expect(await personalDecks('reader')).toMatchObject([{ name: '阅读生词', total: 2 }]);
  const [deck] = await personalDecks('reader');
  const queue = await personalQueue('reader', deck.id);
  expect(queue.card?.anchor).toEqual(anchor);
  await ratePersonalCard('reader', queue, 'good');
  expect((await personalQueue('reader', deck.id)).card?.anchor).toEqual(second);
});
