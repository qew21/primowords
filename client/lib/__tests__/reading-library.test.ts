import { indexReadingMaterial, parseReadingLocation, readingAnchorKey, type ReadingMaterial } from '../../../shared/reading-library';

const material: ReadingMaterial = {
  id: 'private-1', revision: 'v1', kind: 'book', title: 'Library', author: 'Example',
  chapters: [
    { id: 'a', title: 'A', paragraphs: [{ en: 'Pavements, pavements. Constructor!' }, { en: '', zh: '中文' }] },
    { id: 'b', title: 'B', paragraphs: [{ en: 'The pavement.' }] },
  ],
};

test('indexes unique occurrences and inflections without merging exact headwords', () => {
  const { index } = indexReadingMaterial(material);
  expect(index.pavements).toEqual([[0, 0]]);
  expect(index.pavement).toEqual([[0, 0], [1, 0]]);
  expect(index.constructor).toEqual([[0, 0]]);
});

test('rejects ambiguous chapters, invalid text and stale route syntax', () => {
  expect(() => indexReadingMaterial({ ...material, chapters: [material.chapters[0], material.chapters[0]] })).toThrow('重复');
  expect(() => indexReadingMaterial({ ...material, chapters: [{ id: 'a', title: 'A', paragraphs: [{ en: ' ' }] }] })).toThrow('段落');
  const link = { materialId: 'private-1', revision: 'v1', chapterId: 'b', paragraphIndex: '0' };
  expect(readingAnchorKey(parseReadingLocation(link)!)).toBe('private-1/v1/b/0');
  expect(() => parseReadingLocation({ ...link, paragraphIndex: '-1' })).toThrow();
  expect(() => parseReadingLocation({ ...link, chapterId: '../test' })).toThrow();
});
