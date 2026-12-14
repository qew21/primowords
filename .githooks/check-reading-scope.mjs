import { execFileSync } from 'node:child_process';

const root = 'client/agent/reading-questions/';
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });
const paths = git('ls-files', '-z', '--', root).split('\0').filter(Boolean);
const manifest = JSON.parse(git('show', ':' + root + 'manifest.json'));
if (manifest.source?.snapshot !== '≤1.4.0' || manifest.tasks.length !== 446) {
  throw new Error('The staged question manifest must match the 446 bundled quests through 1.4.0.');
}
const expected = new Set([root + 'manifest.json', root + 'README.md']);
for (const task of manifest.tasks) {
  if (task.version !== '≤1.4.0') throw new Error(`Out-of-scope quest ${task.questId}`);
  if (task.status === 'included') expected.add(root + `en/${task.questId}.json`);
}
for (const file of paths) {
  if (!expected.delete(file)) throw new Error(`Keep files outside the public question manifest out of Git: ${file}`);
}
if (expected.size) throw new Error(`Missing staged question files: ${[...expected].join(', ')}`);
