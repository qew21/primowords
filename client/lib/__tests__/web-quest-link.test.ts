import { validateWebQuestLoginReturn, webQuestLoginReturn } from '../web-quest-link';

test('the public story preview survives login with its exact address', () => {
  const href = webQuestLoginReturn('/reading', '?view=story');
  expect(href).toBe('/reading?view=story');
  expect(validateWebQuestLoginReturn(href)).toBe('/reading?view=story');
});

test.each([
  ['/reading', ''],
  ['/reading', '?view=import'],
  ['/reading', '?view=story&word=private'],
  ['/reading', '?view=story&view=story'],
  ['/reading', '?view=%73tory'],
  ['/reading/', '?view=story'],
  ['//example.org/reading', '?view=story'],
  ['https://example.org/reading', '?view=story'],
])('rejects unlisted reading addresses %s%s on both sides of login', (path, search) => {
  expect(webQuestLoginReturn(path, search)).toBeUndefined();
  expect(validateWebQuestLoginReturn(path + search)).toBeUndefined();
});

test('the login parameter cannot supply a fragment or an array of return addresses', () => {
  expect(validateWebQuestLoginReturn('/reading?view=story#other')).toBeUndefined();
  expect(validateWebQuestLoginReturn(['/reading?view=story'])).toBeUndefined();
});

test('public quest links still discard playback and return instructions', () => {
  const query = '?questId=19&itemId=42&section=steps&showStep=1';
  const href = webQuestLoginReturn('/quests', query + '&autoPlayExample=1&returnToStudy=1');
  expect(href).toBe('/quests' + query);
  expect(validateWebQuestLoginReturn(href)).toBe(href);
});
