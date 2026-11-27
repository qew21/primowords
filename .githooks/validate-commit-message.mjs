import { readFileSync } from 'node:fs';

const messagePath = process.argv[2];
if (!messagePath) {
  console.error('Commit message file path was not provided.');
  process.exit(2);
}

const message = readFileSync(messagePath, 'utf8').replace(/\r/g, '');
const subject = message.split('\n', 1)[0];
const headerPattern =
  /^(feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert)\(([a-z0-9]+(?:[./-][a-z0-9]+)*)\)(!)?: (\S.*)$/;
const match = subject.match(headerPattern);

if (!match) {
  console.error(
    'Commit subject must use: type(scope): imperative summary (scope is required).',
  );
  process.exit(1);
}

if ([...subject].length > 72) {
  console.error(`Commit subject is ${[...subject].length} characters; maximum is 72.`);
  process.exit(1);
}

const summary = match[4];
if (summary !== summary.toLowerCase() || summary.endsWith('.')) {
  console.error('Commit summary must be lowercase and must not end with a period.');
  process.exit(1);
}

if (match[3] && !/^BREAKING CHANGE: .+$/m.test(message)) {
  console.error('A breaking-change header must include a BREAKING CHANGE: footer.');
  process.exit(1);
}
