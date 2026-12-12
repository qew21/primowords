import MarkdownIt from 'markdown-it';
import { gameTextHash } from '../../shared/game-text-fragments';
import { indexReadingMaterial, type ReadingChapter, type ReadingParagraph } from '../../shared/reading-library';

export type ReadingDraft = {
  title: string;
  author?: string;
  book?: boolean;
  chapters: Array<Pick<ReadingChapter, 'title' | 'paragraphs' | 'url'>>;
  favorites?: { total: number; missing: string[]; duplicates: number; unmatched: string[]; words: string[] };
};

export const READING_TEXT_LIMIT = 2_000_000;
const chapterLine = /^(?:第[零〇一二三四五六七八九十百千万两\d]+[章节卷部回篇]|(?:chapter|part|book)\s+(?:[0-9]+|[ivxlcdm]+)\b)(?:[.：:、\s—-].{0,120})?$/i;

export function readingParagraph(text: string): ReadingParagraph {
  const columns = text.trim().split('\t');
  // Only explicit columns are translations. Adjacent lines are never paired on a guess.
  if (columns.length === 2 && /[a-z]/i.test(columns[0]) && /\p{Script=Han}/u.test(columns[1])) {
    return { en: columns[0].trim(), zh: columns[1].trim() };
  }
  const value = text.trim();
  return /[a-z]/i.test(value) ? { en: value } : { en: '', zh: value };
}

type Block = { text: string; heading?: boolean };
function* plainBlocks(text: string): Generator<Block> {
  for (const line of text.split(/\r\n?|\n/)) {
    const value = line.trim();
    if (!value) continue;
    const title = /^#{1,6}\s+(.+)/.exec(value);
    yield { text: title ? title[1].trim() : value, heading: !!title || chapterLine.test(value) };
  }
}

function* markdownBlocks(text: string): Generator<Block> {
  // Consume text tokens only. Links keep their labels without fetching or rendering HTML.
  const tokens = new MarkdownIt({ html: false }).parse(text, {});
  for (const [i, token] of tokens.entries()) {
    if (token.type === 'inline') {
      const value = token.children?.map(part => {
        if (part.type === 'softbreak' || part.type === 'hardbreak') return ' ';
        return part.content;
      }).join('').trim();
      if (value) yield { text: value, heading: tokens[i - 1]?.type === 'heading_open' };
    } else if ((token.type === 'fence' || token.type === 'code_block') && token.content.trim()) {
      yield { text: token.content.trim() };
    }
  }
}

export function parseReadingText(text: string, markdown = false): ReadingDraft {
  if (text.length > READING_TEXT_LIMIT) throw new Error('文本超过 200 万字符，请拆分后导入。');
  if (text.includes('\0')) throw new Error('正文含有非法字符，请将文本另存为 UTF-8。');
  const clean = text.replace(/^\uFEFF/, '');
  const chapters: ReadingDraft['chapters'] = [];
  let title = '';
  let current: ReadingDraft['chapters'][number] = { title: '', paragraphs: [] };
  for (const block of markdown ? markdownBlocks(clean) : plainBlocks(clean)) {
    if (block.heading) {
      if (!title && !current.paragraphs.length && !chapters.length) title = block.text;
      if (current.paragraphs.length) chapters.push(current);
      current = { title: block.text, paragraphs: [] };
    } else {
      current.paragraphs.push(readingParagraph(block.text));
    }
  }
  if (current.paragraphs.length) chapters.push(current);
  if (!chapters.length) throw new Error('没有找到可阅读的正文，请检查内容后重试。');
  return { title, chapters };
}

export function finishReadingImport(draft: ReadingDraft, title: string, author?: string, studyFavorites = false) {
  const name = title.trim();
  if (!name) throw new Error('请填写标题。');
  const chapters = draft.chapters.map(({ title: heading, paragraphs, url }, i) => ({
    // SQLite orders chapter IDs lexically when choosing the first vocabulary hit.
    id: 'c' + String(i + 1).padStart(4, '0'),
    title: heading || (draft.chapters.length > 1 ? '序' : name),
    ...(url ? { url } : {}),
    paragraphs,
  }));
  const byline = (author ?? draft.author)?.trim() || '个人导入';
  const revision = gameTextHash(JSON.stringify({ title: name, author: byline, chapters }));
  const indexed = indexReadingMaterial({
    id: 'private-' + revision,
    revision,
    title: name,
    author: byline,
    kind: draft.book || chapters.length > 1 ? 'book' : 'article',
    chapters,
  });
  if (studyFavorites && draft.favorites?.words.length) indexed.readingWords = draft.favorites.words;
  return indexed;
}
