import preview from '../../data/storybooks-0004.json';
import type { IndexedMaterial, ReadingAnchor, ReadingParagraph } from '../../shared/reading-library';

// The preview is indexed at publication time, but is only inserted into a
// reader's private shelf after confirmation. It is never a built-in shelf entry.
type Preview = {
  indexed: IndexedMaterial;
  words: string[];
  count: number;
  level: number;
};

// JSON inference loses tuple lengths. The generator checks every location and
// npm run verify:reading revalidates the full index against the bilingual text.
function checkedPreview(value: { indexed: { index: Record<string, number[][]> } }): Preview {
  const data = value as Preview;
  const { material, index } = data.indexed;
  if (material.kind !== 'article' || !material.credit || !material.url || !material.license
    || material.chapters.length !== 1 || material.chapters[0].paragraphs.length !== 8
    || !index.change?.length || !data.words.every(word => index[word]?.length && material.glossary?.[word])) {
    throw new Error('双语预览数据与索引不一致，请运行 npm run verify:reading 核对。');
  }
  return data;
}

export const storyPreview = checkedPreview(preview);

// Only this verified public edition can supply a shareable link. Never expose
// a private import's file URL, book title, or local reading location.
export function storySource(anchor: ReadingAnchor, paragraph: ReadingParagraph) {
  const { material } = storyPreview.indexed;
  const chapter = material.chapters[0];
  if (material.id !== anchor.materialId || material.revision !== anchor.revision || chapter.id !== anchor.chapterId) return;
  const source = chapter.paragraphs[anchor.paragraphIndex];
  if (!source || source.en !== paragraph.en || source.zh !== paragraph.zh) return;
  return {
    url: material.url + '#text' + String(anchor.paragraphIndex + 2).padStart(2, '0'),
    title: material.title,
    credit: `${material.author} 著 · ${material.credit!.translator} 译 · ${material.credit!.publisher} · ${material.license}`,
  };
}
