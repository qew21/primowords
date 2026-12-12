import { strToU8, zipSync } from 'fflate';
import { DOMParser } from '@xmldom/xmldom';
import { indexReadingMaterial } from '../../../shared/reading-library';
import { finishReadingImport, parseReadingText } from '../reading-material';
import { parseReadingEpub, readReadingFile } from '../reading-material-file.web';
import { readingSamples } from '../reading-material-samples';

// Jest runs in Node. The Web build uses the browser's own XML DOMParser.
beforeAll(() => Object.defineProperty(globalThis, 'DOMParser', { value: DOMParser, configurable: true }));
afterAll(() => Reflect.deleteProperty(globalThis, 'DOMParser'));

test('published bilingual articles and book ship with verified word indexes', () => {
  expect(readingSamples.filter(item => item.material.kind === 'article').length).toBeGreaterThanOrEqual(3);
  expect(readingSamples.some(item => item.material.kind === 'book' && item.material.chapters.length >= 3)).toBe(true);
  for (const item of readingSamples) {
    expect(item.material.id).toMatch(/^sample-/);
    expect(item.material.license).toContain('原创');
    expect(item.index).toEqual(indexReadingMaterial(item.material).index);
  }
  expect(readingSamples[0].index).toMatchObject({ abandon: [[0, 0]], ability: [[0, 1]], abstract: [[0, 2]] });
});

test('plain input preserves explicit bilingual pairs, Chinese paragraphs and stable positions', () => {
  const input = '\uFEFF## 起点\r\nAn ability, an ability.\t一种能力。\n第一章　相遇\n那年夏天。\n\nChapter 2. Rain\nThe rain.';
  const draft = parseReadingText(input);
  const entry = finishReadingImport(draft, 'My book', 'Author');
  expect(entry.material.id).toMatch(/^private-/);
  expect(entry.material.kind).toBe('book');
  expect(entry.material.chapters.map(chapter => chapter.title)).toEqual(['起点', '第一章　相遇', 'Chapter 2. Rain']);
  expect(entry.material.chapters[0].paragraphs).toEqual([{ en: 'An ability, an ability.', zh: '一种能力。' }]);
  expect(entry.material.chapters[1].paragraphs).toEqual([{ en: '', zh: '那年夏天。' }]);
  expect(entry.index.ability).toEqual([[0, 0]]);
  expect(entry.index.rain).toEqual([[2, 0]]);
  expect(entry).toEqual(finishReadingImport(parseReadingText(input.replaceAll('\r\n', '\n')), 'My book', 'Author'));
  expect(entry.material.revision).not.toBe(finishReadingImport(parseReadingText(input + ' Changed'), 'My book', 'Author').material.revision);
  expect(finishReadingImport(parseReadingText('只有中文'), '阅读').index).toEqual({});
});

test('markdown keeps link labels and emphasis without embedding destinations or assigning translations', async () => {
  const file = new File(['# Notes\n\n## A\nRead **this** [text](https://example.org).\n\n第一行。\n\n## B\nHello'], 'lesson.md');
  const draft = await readReadingFile(file);
  expect(draft.title).toBe('Notes');
  expect(draft.chapters).toEqual([
    { title: 'A', paragraphs: [{ en: 'Read this text.' }, { en: '', zh: '第一行。' }] },
    { title: 'B', paragraphs: [{ en: 'Hello' }] },
  ]);
  expect((await readReadingFile(new File(['Text'], 'lesson.txt'))).title).toBe('lesson');
});

test('invalid, empty, too large or binary input fails visibly', async () => {
  expect(() => parseReadingText('  \r\n# Header only\n')).toThrow('正文');
  expect(() => parseReadingText('a\0b')).toThrow('UTF-8');
  expect(() => parseReadingText('a'.repeat(2_000_001))).toThrow('200 万');
  expect(() => finishReadingImport(parseReadingText('a'.repeat(10_001)), 'Title')).toThrow('10000');
  expect(() => finishReadingImport(parseReadingText('x'), '  ')).toThrow('标题');
  await expect(readReadingFile(new File([Uint8Array.of(255)], 'bad.txt'))).rejects.toThrow('UTF-8');
  await expect(readReadingFile(new File(['abc'], 'file.pdf'))).rejects.toThrow('TXT');
  await expect(readReadingFile({ name: 'large.epub', size: 21 * 1024 * 1024 } as File)).rejects.toThrow('20 MB');
});

function makeEpub(options: { href?: string; second?: string; extra?: Record<string, string>; idref?: string } = {}) {
  const entries = {
    mimetype: 'application/epub+zip',
    'META-INF/container.xml': '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OPS/package.opf"/></rootfiles></container>',
    'OPS/package.opf': '<package xmlns="http://www.idpf.org/2007/opf" xmlns:dc="http://purl.org/dc/elements/1.1/">' +
      '<metadata><dc:title>Crossing</dc:title><dc:creator>Lee</dc:creator></metadata><manifest>' +
      '<item id="b" href="' + (options.href ?? '../story/Two%20Words.xhtml#note') + '" media-type="application/xhtml+xml"/>' +
      '<item id="a" href="one.xhtml" media-type="application/xhtml+xml"/>' +
      '<item id="contents" href="toc.xhtml" properties="nav" media-type="application/xhtml+xml"/></manifest>' +
      '<spine><itemref idref="contents"/><itemref idref="a"/><itemref idref="' + (options.idref ?? 'b') + '"/></spine></package>',
    'story/Two Words.xhtml': options.second ?? '<html><head><title>Day 2</title></head><body><section><p>渡船到岸。</p></section></body></html>',
    'OPS/one.xhtml': '<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>Day 1</h1><p>One <i>blue</i> boat.</p>' +
      '<script>secret()</script><p hidden="">Hidden</p><div>Here&nbsp;we go.<br/>Again.</div></body></html>',
    ...options.extra,
  };
  return zipSync(Object.fromEntries(Object.entries(entries).map(([name, data]) => [name, strToU8(data)])));
}

test('EPUB respects the spine, supports relative encoded paths, and extracts inert text only', () => {
  const draft = parseReadingEpub(makeEpub());
  expect(draft).toEqual({
    title: 'Crossing', author: 'Lee', book: true,
    chapters: [
      { title: 'Day 1', paragraphs: [{ en: 'One blue boat.' }, { en: 'Here we go.' }, { en: 'Again.' }] },
      { title: 'Day 2', paragraphs: [{ en: '', zh: '渡船到岸。' }] },
    ],
  });
});

test('EPUB fails for invalid paths, broken references, malformed archives or unsupported encrypted books', () => {
  expect(() => parseReadingEpub(makeEpub({ href: 'https://example.org/remote.xhtml' }))).toThrow('包内');
  expect(() => parseReadingEpub(makeEpub({ href: '../../outside.xhtml' }))).toThrow('超出');
  expect(() => parseReadingEpub(makeEpub({ href: 'missing.xhtml' }))).toThrow('缺失');
  expect(() => parseReadingEpub(makeEpub({ idref: 'missing' }))).toThrow('清单');
  expect(() => parseReadingEpub(makeEpub({ extra: { 'META-INF/encryption.xml': 'encrypted' } }))).toThrow('加密');
  expect(() => parseReadingEpub(makeEpub({ second: '<!DOCTYPE foo [<!ENTITY x "A">]><html/>' }))).toThrow('实体');
  expect(() => parseReadingEpub(makeEpub({ second: '<broken/>' }))).toThrow('有效');
  expect(() => parseReadingEpub(new Uint8Array(50))).toThrow('解压');
});
