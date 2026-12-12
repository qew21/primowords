import preview from '../../data/storybooks-0004.json';
import type { IndexedMaterial } from '../../shared/reading-library';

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
