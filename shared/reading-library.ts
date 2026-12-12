import { normalizeVocabularyWord, vocabularyLookupTokens } from './study-word-forms.js';

export type ReadingParagraph = { en: string; zh?: string };
export type ReadingChapter = { id: string; title: string; paragraphs: ReadingParagraph[]; url?: string };
export type ReadingMaterial = {
  id: string; title: string; author: string; kind: 'article' | 'book'; revision: string;
  chapters: ReadingChapter[]; license?: string; url?: string;
  credit?: { publisher: string; translator: string; licenseUrl: string };
  glossary?: Record<string, string>;
};
export type ReadingIndex = Record<string, [chapterIndex: number, paragraphIndex: number][]>;
export type IndexedMaterial = { material: ReadingMaterial; index: ReadingIndex; readingWords?: string[] };

export function readingSourceUrl(value: string) {
  const url = new URL(value);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || value.length > 4096) {
    throw new Error('收藏网址无效，请检查网页来源。');
  }
  return url.href;
}

export function readingId(value: string) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,120}$/.test(value)) throw new Error('阅读内容编号或版本无效，请检查素材包。');
  return value;
}

export function readingWord(text: string) {
  const word = normalizeVocabularyWord(text);
  if (!/^[a-z]+(?:['-][a-z]+)*$/.test(word) || word.length > 120) throw new Error('请选择一个英文单词。');
  return word;
}

export function readingTokens(en: string): string[] {
  return (en.match(/[a-z]+(?:['’‐‑‒–—-][a-z]+)*/gi) ?? []).map(normalizeVocabularyWord);
}

/** One exact key plus any unambiguous indexed form. Never guess from a suffix. */
export function paragraphWords(en: string) {
  const result = new Set<string>();
  for (const token of readingTokens(en)) {
    if (token.length <= 120) for (const key of vocabularyLookupTokens(token)) result.add(key);
  }
  return result;
}

function checkTitle(text: string) {
  if (typeof text !== 'string' || !text.trim() || text.length > 300) throw new Error('请检查作品、作者和章节名称，长度应为 1 至 300 字。');
}

export function checkReadingParagraph(p: ReadingParagraph) {
  if (!p || typeof p.en !== 'string' || (p.zh !== undefined && typeof p.zh !== 'string')
    || (!p.en.trim() && !p.zh?.trim()) || p.en.length > 10000 || (p.zh?.length ?? 0) > 10000) {
    throw new Error('段落为空或过长，请拆分为不超过 10000 字的段落后再导入。');
  }
  return p;
}

/** Only run when publishing a pack or explicitly importing a new file. */
export function indexReadingMaterial(material: ReadingMaterial): IndexedMaterial {
  readingId(material.id);
  readingId(material.revision);
  checkTitle(material.title);
  checkTitle(material.author);
  if (!['article', 'book'].includes(material.kind) || !Array.isArray(material.chapters)
    || !material.chapters.length || material.chapters.length > 5000) throw new Error('请检查素材类型和章节，支持 1 至 5000 章。');
  const index: ReadingIndex = Object.create(null);
  const chapterIds = new Set<string>();
  let size = 0;
  material.chapters.forEach((chapter, ci) => {
    checkTitle(chapter.title);
    if (chapterIds.has(readingId(chapter.id)) || !Array.isArray(chapter.paragraphs) || !chapter.paragraphs.length) {
      throw new Error('章节编号重复或正文为空，请检查章节「' + chapter.title + '」。');
    }
    chapterIds.add(chapter.id);
    chapter.paragraphs.forEach((paragraph, pi) => {
      checkReadingParagraph(paragraph);
      size += paragraph.en.length + (paragraph.zh?.length ?? 0);
      if (size > 10_000_000) throw new Error('作品超过 1000 万字符，请拆分为多册导入。');
      for (const word of paragraphWords(paragraph.en)) (index[word] ??= []).push([ci, pi]);
    });
  });
  return { material, index };
}

export type ReadingAnchor = { materialId: string; revision: string; chapterId: string; paragraphIndex: number };
export function readingAnchorKey(anchor: ReadingAnchor) {
  if (!Number.isSafeInteger(anchor.paragraphIndex) || anchor.paragraphIndex < 0) throw new Error('阅读位置无效，请重新打开原文。');
  return [readingId(anchor.materialId), readingId(anchor.revision), readingId(anchor.chapterId), anchor.paragraphIndex].join('/');
}

export function parseReadingLocation(params: Record<string, string | string[] | undefined>): ReadingAnchor | null {
  if (params.materialId === undefined) return null;
  const { materialId, revision, chapterId, paragraphIndex } = params;
  if (typeof materialId !== 'string' || typeof revision !== 'string' || typeof chapterId !== 'string'
    || typeof paragraphIndex !== 'string' || !/^(0|[1-9]\d*)$/.test(paragraphIndex)) throw new Error('阅读链接不完整，请从书架重新打开。');
  const anchor = { materialId, revision, chapterId, paragraphIndex: Number(paragraphIndex) };
  readingAnchorKey(anchor);
  return anchor;
}
