import { LEARNING_HELP, nextStartupHelp } from '../help-content';
import { PROFILE_HELP } from '../profile-help';

test('startup follows the help screen order and wraps after the final item', () => {
  const expected = [
    ...LEARNING_HELP.map(item => item.id),
    ...PROFILE_HELP.flatMap(group => group.items.map(item => `profile:${item.title.en}`)),
  ];
  expect(new Set(expected).size).toBe(expected.length);
  let last: string | null = null;
  for (const id of expected) {
    last = nextStartupHelp(last).id;
    expect(last).toBe(id);
  }
  expect(nextStartupHelp(last).id).toBe(expected[0]);
  expect(nextStartupHelp('obsolete-help-id').id).toBe(expected[0]);
});
