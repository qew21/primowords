// Refresh explicitly from the publisher's saved HTML. Tests and exports never request the website.
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { indexReadingMaterial, readingTokens } from '../shared/reading-library.ts';

const source = 'https://www.storybookscanada.ca/stories/zh/0004/';
const licenseUrl = 'https://creativecommons.org/licenses/by/3.0/';
const output = new URL('../data/storybooks-0004.json', import.meta.url);
const audioOutput = new URL('../data/storybooks-0004-audio.json', import.meta.url);
const audioDir = fileURLToPath(new URL('../web/public/local-study-audio/storybooks-0004/', import.meta.url));
// Pin the reviewed recordings in publisher page order. Rebuilding the manifest
// from a swapped pair of clips must not silently bless a different mapping.
const audioRevision = 'cb6a3c827679cffc41f0177f';
const recordings = {
  en: {
    narrator: 'Darshan Soni', source: 'https://www.storybookscanada.ca/stories/en/0004/',
    orderHash: 'e885816a2108ffcf058e04015b0e784406391394594cb12af0849895299bc5ab',
  },
  zh: {
    narrator: 'Zhuo Sun', source,
    orderHash: 'dc4ccded35e79cc016014235e08aa9278bc66418436b70c6c6590f695cb53464',
  },
};
const expected = {
  en: 'Goat, Dog, and Cow', zh: '山羊、野狗、和水牛',
  author: 'Fabian Wakholi', translator: 'dohliam',
};
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

function extract(html, lang = 'zh') {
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
  const labels = ['Written by: ' + expected.author, 'Level: Level 2', 'Read by: ' + recordings[lang].narrator];
  if (lang === 'zh') labels.push('Translated by: ' + expected.translator);
  for (const label of labels) {
    assert(credits.includes(label), '署名或级别发生变化，请检查 ' + label);
  }
  const title = unique(root, n => n.name === 'h1', '标题');
  const language = (node, key) => text(unique(node, n => n.attribs.class?.split(/\s+/).includes(key), key));
  assert.equal(language(title, 'def'), expected[lang]);
  assert.equal(language(title, 'l1'), expected.en);

  const pages = all(root, n => /^text\d+$/.test(n.attribs.id ?? ''));
  assert.equal(pages.length, 9, '应包含封面和八页正文。');
  assert.equal(pages[0].attribs.id, 'text01');
  return pages.slice(1).map((page, i) => {
    const number = '0' + (i + 2);
    assert.equal(page.attribs.id, 'text' + number);
    const audio = unique(page, n => n.name === 'audio', lang + ' 音频 ' + number);
    assert.equal(audio.attribs.id, 'audio' + number);
    assert.equal(audio.attribs.src, '/audio/' + lang + '/0004/mp3/' + number + '.mp3');
    const en = language(page, 'l1');
    if (lang === 'en') {
      assert.equal(language(page, 'def'), en, '英文朗读页的正文与对照行不一致。');
      return { en };
    }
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

async function verifiedMaterial() {
  const stored = JSON.parse(await readFile(output, 'utf8'));
  assert.deepEqual(JSON.parse(JSON.stringify(build(stored.indexed.material.chapters[0].paragraphs))), stored,
    '示例版本、署名或索引不一致，请用已审核的原网页重新生成。');
  assert.equal(stored.indexed.material.revision, audioRevision, '正文版本与已审核的朗读版本不一致，请重新核实两种语言的音频。');
  return stored.indexed.material;
}

async function prepareAudio(material, folder) {
  const [chapter] = material.chapters;
  const manifest = {
    materialId: material.id, revision: material.revision, chapterId: chapter.id,
    license: material.license, licenseUrl: material.credit.licenseUrl,
  };
  const files = new Map();
  for (const [lang, { narrator, source, orderHash }] of Object.entries(recordings)) {
    const clips = [];
    for (const [i] of chapter.paragraphs.entries()) {
      // Publisher page 01 is the cover, not the first paragraph.
      const file = lang + '-0' + (i + 2) + '.mp3';
      const bytes = await readFile(join(folder, file));
      assert(bytes.length > 0 && bytes[0] === 0xff && bytes[1] === 0xfb, '无效的朗读 MP3 ' + file);
      files.set(file, bytes);
      clips.push({ file, sha256: createHash('sha256').update(bytes).digest('hex') });
    }
    assert.equal(digest(clips.map(c => c.sha256)), orderHash, lang + ' 朗读音频或页序与审核版本不符，请核对第 02 至 09 页。');
    manifest[lang] = { narrator, source, clips };
  }
  return { manifest, files };
}

async function verifyAudio(material) {
  const { manifest, files } = await prepareAudio(material, audioDir);
  assert.deepEqual((await readdir(audioDir)).sort(), [...files.keys()].sort(), '朗读目录只应包含 16 个正文音频。');
  assert.deepEqual(JSON.parse(await readFile(audioOutput, 'utf8')), manifest,
    '朗读清单的版本、署名、片段顺序或校验和不一致，请使用 --audio 重新打包。');
}

const input = process.argv[2];
if (input === '--check') {
  await verifyAudio(await verifiedMaterial());
} else if (input === '--audio') {
  const folder = process.argv[3];
  if (!folder) throw new Error('请指定含 story.html、story-en.html 和双语 MP3 的本地目录。');
  const material = await verifiedMaterial();
  const paragraphs = material.chapters[0].paragraphs;
  assert.deepEqual(extract(await readFile(join(folder, 'story.html'), 'utf8')), paragraphs, '中英双语页与现有正文不一致。');
  assert.deepEqual(extract(await readFile(join(folder, 'story-en.html'), 'utf8'), 'en'),
    paragraphs.map(({ en }) => ({ en })), '英文朗读页与现有正文不一致。');
  // Validate both source pages and all bytes before touching any shipped file.
  const { manifest, files } = await prepareAudio(material, folder);
  await mkdir(audioDir, { recursive: true });
  for (const [file, bytes] of files) await writeFile(join(audioDir, file), bytes);
  await writeFile(audioOutput, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  await verifyAudio(material);
} else {
  if (!input) throw new Error('请提供从 ' + source + ' 保存的 HTML 文件，或使用 --check。');
  const data = build(extract(await readFile(input, 'utf8')));
  await writeFile(output, JSON.stringify(data, null, 2) + '\n', 'utf8');
}
console.log('Verified Storybooks Canada #0004 · CC BY 3.0');
