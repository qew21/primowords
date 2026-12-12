import { unzipSync } from 'fflate';
import { readingSourceUrl, readingTokens, readingWord } from '../../shared/reading-library';
import { parseReadingText, readingParagraph, type ReadingDraft } from './reading-material';

const MiB = 1024 * 1024;
const EPUB_LIMIT = 20 * MiB;
const TEXT_LIMIT = 6 * MiB;

function decode(bytes: Uint8Array, name: string) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new Error('无法读取「' + name + '」，请将文本另存为 UTF-8。');
  }
}

function parseXml(bytes: Uint8Array, path: string, expected: string) {
  const source = decode(bytes, path);
  // Only consume inert XML nodes. Reject entity declarations and never mount book markup.
  if (/<!ENTITY|<!DOCTYPE[^>]*\[/i.test(source)) throw new Error('EPUB 含自定义实体，无法安全读取。请导出为纯文本。');
  const doc = new DOMParser().parseFromString(source.replace(/&nbsp;/g, '&#160;'), 'application/xml');
  if (doc.documentElement?.localName !== expected || doc.getElementsByTagName('parsererror').length) {
    throw new Error('EPUB 内的「' + path + '」不是有效的 ' + expected + ' 文档，请重新导出。');
  }
  return doc;
}

function elements(node: Element | Document, tag: string) {
  return Array.from(node.getElementsByTagNameNS('*', tag));
}

// These are ZIP member names, never filesystem paths or remote requests.
function localPath(base: string, href: string | null) {
  if (!href) throw new Error('EPUB 缺少文件路径，请检查书籍目录。');
  const parts = base.split('/').slice(0, -1);
  let value: string;
  try { value = decodeURIComponent(href.split(/[?#]/)[0]); }
  catch { throw new Error('EPUB 章节路径编码无效，请检查书籍目录。'); }
  if (!value || value.startsWith('/') || /[:\\\0]/.test(value)) throw new Error('EPUB 仅支持包内相对路径。');
  for (const part of value.split('/')) {
    if (part === '..') {
      if (!parts.pop()) throw new Error('EPUB 章节路径超出了书籍目录。');
    } else if (part && part !== '.') parts.push(part);
  }
  return parts.join('/');
}

const ignored = new Set(['script', 'style', 'svg', 'iframe', 'audio', 'video', 'nav', 'noscript', 'template', 'rt', 'rp']);
const lines = new Set(['p', 'div', 'section', 'article', 'li', 'br', 'tr', 'td', 'blockquote', 'pre', 'dt', 'dd', 'figcaption']);

function readChapter(doc: Document, number: number) {
  const body = elements(doc, 'body')[0];
  if (!body) throw new Error('EPUB 第 ' + number + ' 章缺少正文，请检查原文件。');
  const paragraphs: ReadingDraft['chapters'][number]['paragraphs'] = [];
  let text = '';
  let title = '';
  const flush = () => {
    const line = text.replace(/\s+/g, ' ').trim();
    if (line) paragraphs.push(readingParagraph(line));
    text = '';
  };
  function visit(node: Node, depth: number) {
    if (depth > 128) throw new Error('EPUB 章节层级过深，请转换为纯文本后导入。');
    if (node.nodeType === 3 || node.nodeType === 4) { text += node.nodeValue; return; }
    if (node.nodeType !== 1) return;
    const element = node as Element;
    const tag = element.localName.toLowerCase();
    if (ignored.has(tag) || element.hasAttribute('hidden') || element.getAttribute('aria-hidden') === 'true') return;
    const heading = /^h[1-6]$/.test(tag);
    const block = heading || lines.has(tag);
    if (block) flush();
    for (let child = node.firstChild; child; child = child.nextSibling) visit(child, depth + 1);
    if (heading && !title && !paragraphs.length && text.trim()) {
      title = text.trim();
      text = '';
    }
    if (block) flush();
  }
  visit(body, 0);
  flush();
  return { title: title || elements(doc, 'title')[0]?.textContent?.trim() || '第 ' + number + ' 章', paragraphs };
}

export function parseReadingEpub(data: Uint8Array): ReadingDraft {
  if (data.length > EPUB_LIMIT) throw new Error('EPUB 超过 20 MB，请压缩插图或分册导入。');
  if (data.length < 22) throw new Error('EPUB 文件不完整，请重新选择。');
  let expanded = 0;
  // Resolve the package and spine first so images, fonts and media are never inflated.
  function read(paths: Set<string>) {
    const sizes = new Map<string, number>();
    let count = 0;
    let files: ReturnType<typeof unzipSync>;
    try {
      files = unzipSync(data, {
        filter({ name, originalSize, size }) {
          if (++count > 20_000) throw new Error('EPUB 文件数量过多，请分册导入。');
          if (name === 'META-INF/encryption.xml') throw new Error('EPUB 包含加密资源，请使用未加密的版本。');
          if (!paths.has(name)) return false;
          if (sizes.has(name) || name === '__proto__') throw new Error('EPUB 目录含有重复或无效的文件名。');
          expanded += Math.max(size, originalSize);
          if (expanded > 24 * MiB || originalSize > TEXT_LIMIT) throw new Error('EPUB 正文过大，请拆分章节或分册导入。');
          sizes.set(name, originalSize);
          return true;
        },
      });
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('EPUB')) throw error;
      throw new Error('解压 EPUB 失败，请检查文件是否损坏或加密。');
    }
    for (const name of paths) {
      if (!sizes.has(name) || files[name]?.length !== sizes.get(name)) throw new Error('EPUB 文件缺失或大小不符，请检查「' + name + '」。');
    }
    return files;
  }
  const container = 'META-INF/container.xml';
  const header = read(new Set(['mimetype', container]));
  if (decode(header.mimetype, 'mimetype').trim() !== 'application/epub+zip') throw new Error('EPUB 文件类型无效。');
  const root = elements(parseXml(header[container], container, 'container'), 'rootfile')[0];
  const opf = localPath('', root?.getAttribute('full-path'));
  const doc = parseXml(read(new Set([opf]))[opf], opf, 'package');
  const manifest = elements(doc, 'manifest')[0];
  const spine = elements(doc, 'spine')[0];
  if (!spine || !manifest) throw new Error('EPUB 缺少书脊顺序或资源清单。');
  const resources = new Map<string, Element>();
  for (const item of elements(manifest, 'item')) {
    const id = item.getAttribute('id');
    if (!id || resources.has(id)) throw new Error('EPUB 资源编号缺失或重复。');
    resources.set(id, item);
  }
  const paths = new Set<string>();
  for (const ref of elements(spine, 'itemref')) {
    const id = ref.getAttribute('idref');
    const item = id ? resources.get(id) : null;
    if (!item) throw new Error('EPUB 正文章节在资源清单中不存在，请检查书脊顺序。');
    if (item.getAttribute('properties')?.split(/\s+/).includes('nav')) continue;
    if (item.getAttribute('media-type') !== 'application/xhtml+xml') throw new Error('EPUB 含非 XHTML 章节，请导出为文本版 EPUB。');
    const path = localPath(opf, item.getAttribute('href'));
    if (paths.has(path)) throw new Error('EPUB 书脊中存在重复的章节路径。');
    paths.add(path);
  }
  if (!paths.size || paths.size > 5000) throw new Error('EPUB 需包含 1 至 5000 章正文。');
  const files = read(paths);
  const chapters: ReadingDraft['chapters'] = [];
  for (const path of paths) {
    const chapter = readChapter(parseXml(files[path], path, 'html'), chapters.length + 1);
    // Image-only cover and illustration pages have no readable paragraphs.
    if (chapter.paragraphs.length) chapters.push(chapter);
  }
  if (!chapters.length) throw new Error('EPUB 没有可提取的正文。扫描版或图片书请先转换为文字。');
  return {
    title: elements(doc, 'title')[0]?.textContent?.trim() || '',
    author: elements(doc, 'creator')[0]?.textContent?.trim(),
    book: true, chapters,
  };
}

/** The extension exports a local array. Never fetch URLs or carry account, timestamp or definition fields into the library. */
export function parseBrowserFavorites(text: string): ReadingDraft {
  let rows: unknown;
  try { rows = JSON.parse(text.replace(/^\uFEFF/, '')); }
  catch { throw new Error('收藏 JSON 无法解析，请从原语浏览器扩展重新导出。'); }
  if (!Array.isArray(rows) || !rows.length) throw new Error('请选择原语浏览器扩展导出的非空收藏 JSON 数组。');

  const groups = new Map<string, { chapter: ReadingDraft['chapters'][number]; seen: Set<string> }>();
  const missing: string[] = [], unmatched: string[] = [];
  const matched = new Set<string>();
  let duplicates = 0;
  for (const [i, row] of rows.entries()) {
    const label = '收藏 JSON 第 ' + (i + 1) + ' 条';
    if (!row || typeof row !== 'object' || typeof row.word !== 'string' || !row.word.trim() ||
      ['title', 'url', 'sentence', 'sentenceTranslation', 'sentenceSource', 'definition'].some(field =>
        row[field] !== undefined && typeof row[field] !== 'string')) {
      throw new Error(label + '格式错误，请检查单词和例句字段。');
    }
    const rawWord = row.word.trim();
    const en = row.sentence?.trim();
    if (!en) { missing.push(rawWord); continue; }
    const zh = row.sentenceTranslation?.trim();
    let url: string | undefined;
    if (row.url?.trim()) {
      try { url = readingSourceUrl(row.url.trim()); }
      catch { throw new Error(label + '的网址无效，请使用不含账号凭据的 HTTP 或 HTTPS 网址。'); }
    }
    const title = row.title?.trim() || (url ? new URL(url).hostname : '未标注网页标题');
    const bing = row.sentenceSource === 'bing';
    const key = JSON.stringify([title, url, bing]);
    let group = groups.get(key);
    if (!group) {
      const heading = bing ? '必应词典例句 · ' + title : title;
      if (heading.length > 300) throw new Error(label + '的网页标题超过 300 字，请缩短标题后重试。');
      group = { chapter: { title: heading, url, paragraphs: [] }, seen: new Set() };
      groups.set(key, group);
    }

    // A different sentence in the same export must not turn an unrelated favorite into a study target.
    let word: string | undefined;
    try { word = readingWord(rawWord); } catch { /* Phrases remain readable but cannot be individual study words. */ }
    if (word && readingTokens(en).includes(word)) matched.add(word);
    else unmatched.push(rawWord);
    const paragraph = zh ? { en, zh } : { en };
    const fingerprint = JSON.stringify(paragraph);
    if (group.seen.has(fingerprint)) { duplicates++; continue; }
    group.seen.add(fingerprint);
    group.chapter.paragraphs.push(paragraph);
  }

  if (!groups.size) throw new Error('这 ' + rows.length + ' 条收藏都没有原句。请在扩展中添加例句，或导出 TSV 到「个人牌组」学习单词和释义。');
  return {
    title: '网页收藏', author: '原语浏览器扩展',
    chapters: [...groups.values()].map(group => group.chapter),
    favorites: { total: rows.length, missing, duplicates, unmatched, words: [...matched] },
  };
}

export async function readReadingFile(file: File): Promise<ReadingDraft> {
  if (!/\.(txt|md|markdown|epub|json)$/i.test(file.name)) throw new Error('请选择 TXT、Markdown、EPUB 或浏览器收藏 JSON。');
  const epub = /\.epub$/i.test(file.name);
  if (!file.size || file.size > (epub ? EPUB_LIMIT : TEXT_LIMIT)) {
    throw new Error('请检查文件大小。TXT、Markdown 和收藏 JSON 支持 6 MB 以内，EPUB 支持 20 MB 以内，文件不能为空。');
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (/\.json$/i.test(file.name)) return parseBrowserFavorites(decode(bytes, file.name));
  const draft = epub ? parseReadingEpub(bytes) : parseReadingText(decode(bytes, file.name), /\.(md|markdown)$/i.test(file.name));
  return { ...draft, title: draft.title || file.name.replace(/\.[^.]+$/, '') };
}

export const pickReadingFile = typeof document === 'undefined' ? null : (onSelect: (fileName: string, draft: Promise<ReadingDraft>) => void) => {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.txt,.md,.markdown,.epub,.json';
  input.onchange = () => {
    const file = input.files?.[0];
    if (file) onSelect(file.name, readReadingFile(file));
  };
  input.click();
};
