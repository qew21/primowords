// Refresh explicitly from the publisher's saved HTML. Tests and exports never request the website.
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { indexReadingMaterial, readingTokens } from '../shared/reading-library.ts';

const source = 'https://www.storybookscanada.ca/stories/zh/0004/';
const licenseUrl = 'https://creativecommons.org/licenses/by/3.0/';
const output = new URL('../data/storybooks-0004.json', import.meta.url);
const expected = {
  en: 'Goat, Dog, and Cow', zh: '山羊、野狗、和水牛',
  author: 'Fabian Wakholi', translator: 'dohliam',
};
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

function extract(html) {
  const { parseDocument, DomUtils } = createRequire(new URL('../web/package.json', import.meta.url))('htmlparser2');
  const root = parseDocument(html);
  const all = (node, test) => DomUtils.findAll(test, node.children);
  const text = node => DomUtils.textContent(node).replace(/\s+/g, ' ').trim();
  const unique = (node, predicate, label) => {
    const matches = all(node, predicate);
    assert.equal(matches.length, 1, 'Storybooks 页面结构有变化，请检查 ' + label);
    return matches[0];
  };
  const licenses = all(root, n => n.name === 'a' && n.attribs.rel === 'license');
  assert.deepEqual([...new Set(licenses.map(a => a.attribs.href))], [licenseUrl], '请重新核实原作授权。');
  const credits = all(root, n => n.name === 'h5').map(text);
  for (const label of ['Written by: ' + expected.author, 'Translated by: ' + expected.translator, 'Level: Level 2']) {
    assert(credits.includes(label), '署名或级别发生变化，请检查 ' + label);
  }
  const title = unique(root, n => n.name === 'h1', '标题');
  const language = (node, key) => text(unique(node, n => n.attribs.class?.split(/\s+/).includes(key), key));
  assert.equal(language(title, 'def'), expected.zh);
  assert.equal(language(title, 'l1'), expected.en);

  const pages = all(root, n => /^text\d+$/.test(n.attribs.id ?? ''));
  assert.equal(pages.length, 9, '应包含封面和八页正文。');
  return pages.slice(1).map((page, i) => {
    assert.equal(page.attribs.id, 'text0' + (i + 2));
    const en = language(page, 'l1');
    const zh = language(page, 'def').replace(/(?<=[\p{Script=Han}，。、！？])\s+(?=[\p{Script=Han}，。、！？])/gu, '');
    return { en, zh };
  });
}

function build(paragraphs) {
  assert.equal(paragraphs.length, 8);
  for (const p of paragraphs) {
    assert.match(p.en, /[a-z]/i);
    assert.match(p.zh, /\p{Script=Han}/u);
  }
  const title = expected.en + ' · ' + expected.zh;
  const record = {
    title, author: expected.author, kind: 'article', url: source, license: 'CC BY 3.0',
    credit: { publisher: 'Storybooks Canada', translator: expected.translator, licenseUrl },
    glossary: { driver: '司机', fare: '车费', change: '找回的零钱' },
    chapters: [{ id: 'c0001', title, paragraphs }],
  };
  const revision = digest(record).slice(0, 24);
  const indexed = indexReadingMaterial({ id: 'private-' + revision, revision, ...record });
  const words = Object.keys(record.glossary);
  for (const word of words) assert(indexed.index[word]?.length, '示例缺少目标词 ' + word);
  const count = paragraphs.reduce((n, p) => n + readingTokens(p.en).length, 0);
  return { indexed, words, count, level: 2 };
}

const input = process.argv[2];
if (input === '--check') {
  const stored = JSON.parse(await readFile(output, 'utf8'));
  assert.deepEqual(JSON.parse(JSON.stringify(build(stored.indexed.material.chapters[0].paragraphs))), stored,
    '示例版本、署名或索引不一致，请用已审核的原网页重新生成。');
} else {
  if (!input) throw new Error('请提供从 ' + source + ' 保存的 HTML 文件，或使用 --check。');
  const data = build(extract(await readFile(input, 'utf8')));
  await writeFile(output, JSON.stringify(data, null, 2) + '\n', 'utf8');
}
console.log('Verified Storybooks Canada #0004 · CC BY 3.0');
