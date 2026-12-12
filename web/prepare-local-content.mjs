import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { strFromU8, unzipSync } from 'fflate';
import { loadWebEnvironment } from '../scripts/web-environment.mjs';
import { loadReadingQuestionBank, prepareReadingQuestions } from './prepare-reading-questions.mjs';

const webRoot = path.dirname(fileURLToPath(import.meta.url));
const workspaceRoot = path.resolve(webRoot, '..');
const envFile = path.join(webRoot, '.env.local');
const exampleFile = path.join(webRoot, '.env.example');
const archivePath = path.join(workspaceRoot, 'data', 'local-content-1.4.0.zip');
const MINIMUM_PRE14_QUEST_COUNT = 445;
const publicContentRoot = path.join(webRoot, 'public', 'local-content');
const revisionRoot = path.join(publicContentRoot, 'edge-search-data');
const stagingRoot = path.join(webRoot, `.local-content-staging-${process.pid}`);

try {
  await fs.access(envFile);
} catch (error) {
  if (error?.code !== 'ENOENT') throw error;
  await fs.copyFile(exampleFile, envFile);
}

await loadWebEnvironment(webRoot);
if (process.env.EXPO_PUBLIC_LOCAL_MODE?.trim() !== 'true') {
  console.log('Local content preparation skipped because EXPO_PUBLIC_LOCAL_MODE is false.');
  process.exit(0);
}

let archiveBytes;
try {
  archiveBytes = await fs.readFile(archivePath);
} catch (error) {
  throw new Error(`The checked-in local content archive is missing: ${archivePath}`, { cause: error });
}

let entries;
try {
  entries = unzipSync(archiveBytes);
} catch (error) {
  throw new Error(`The checked-in local content archive is invalid: ${archivePath}`, { cause: error });
}

const manifestPaths = Object.keys(entries).filter((name) => /^edge-search-data\/[a-f0-9]{20}\/manifest\.json$/u.test(name));
if (manifestPaths.length !== 1) throw new Error('The local content archive must contain exactly one versioned manifest.');
const manifestPath = manifestPaths[0];
const revision = manifestPath.split('/')[1];
const contentPrefix = `edge-search-data/${revision}/`;
const manifest = JSON.parse(strFromU8(entries[manifestPath]));
const catalogPath = `${contentPrefix}catalog.json`;
const catalog = entries[catalogPath] ? JSON.parse(strFromU8(entries[catalogPath])) : null;
if (manifest.revision !== revision || manifest.profile !== 'ecdict-demo-v1'
  || manifest.latestSnapshot !== '≤1.4.0'
  || !Number.isSafeInteger(manifest.questCount) || manifest.questCount < MINIMUM_PRE14_QUEST_COUNT
  || !Array.isArray(catalog?.quests) || catalog.quests.length !== manifest.questCount
  || new Set(catalog.quests.map((quest) => quest.id)).size !== manifest.questCount
  || catalog.latestSnapshot !== '≤1.4.0'
  || catalog.quests.some((quest) => typeof quest.version !== 'string' || !isAtOrBefore14(quest.version))) {
  throw new Error(`The local content archive must contain at least ${MINIMUM_PRE14_QUEST_COUNT} unique tasks through version 1.4.0.`);
}
if (Object.keys(entries).some((name) => /\.(?:mp3|ogg|wav|m4a|flac|wem|opus|aac)$/iu.test(name))) {
  throw new Error('The demo archive must not contain audio. Demo recordings are shipped separately in web/public/local-study-audio.');
}
const demoTargets = JSON.parse(await fs.readFile(path.join(workspaceRoot, 'shared', 'local-study-examples.json'), 'utf8'));
function readDemoJson(relativePath) {
  const bytes = entries[`${contentPrefix}${relativePath}`];
  if (!bytes) throw new Error(`Local demo is missing ${relativePath}.`);
  return JSON.parse(strFromU8(bytes));
}
const examples = readDemoJson('study-data/genshin-study-examples.generated.json');
const dictionary = readDemoJson('study-data/word-knowledge.generated.json');
for (const [word, target] of Object.entries(demoTargets)) {
  const example = examples.entries?.[word];
  const frequency = dictionary[word]?.frequency;
  const quest = readDemoJson(`quests/${target.questId}.json`);
  const dialogue = quest.dialogue.find((line) => line.id === target.itemId);
  if (examples.sourceRevision !== revision || !dialogue || example?.questId !== target.questId
    || example.itemId !== target.itemId || example.dialogId !== dialogue.dialogId
    || example.version !== quest.version || example.canOpenQuest !== true
    || !dialogue.text.en?.trim() || !dialogue.text.zh?.trim()
    || example.exampleEn !== dialogue.text.en || example.exampleZh !== dialogue.text.zh
    || frequency?.dictionaryEntry !== true
    || !Number.isSafeInteger(frequency.cocaRank) || frequency.cocaRank <= 0
    || !Number.isSafeInteger(frequency.bncRank) || frequency.bncRank <= 0) {
    throw new Error(`Local demo has a missing or mismatched quest example or frequency for ${word}.`);
  }
}
const expectedRecordings = new Set(Object.keys(demoTargets).map((word) => `${word}-word.mp3`));
const demoRecordingDir = path.join(webRoot, 'public', 'local-study-audio', 'v1');
const recordings = await fs.readdir(demoRecordingDir, { withFileTypes: true });
if (expectedRecordings.size !== 3 || recordings.length !== expectedRecordings.size
  || recordings.some((entry) => !entry.isFile() || !expectedRecordings.has(entry.name))) {
  throw new Error('Local demo must contain exactly one pronunciation recording for each of its three word cards.');
}

const questions = await loadReadingQuestionBank(catalog, revision);

const targetRoot = path.join(revisionRoot, revision);
if (await isPrepared(targetRoot, revision, manifest.questCount)) {
  await prepareReadingQuestions(targetRoot, questions, readDemoJson);
  await updateEnvRevision(revision, questions.revision);
  await prunePreviousDemoRevisions();
  console.log(`Local content ${revision} is already prepared.`);
  process.exit(0);
}

let stagingCreated = false;
try {
  await fs.mkdir(stagingRoot, { recursive: false });
  stagingCreated = true;
  for (const [name, contents] of Object.entries(entries)) {
    if (!name.startsWith(contentPrefix) || name.includes('\\')) {
      throw new Error(`Unexpected path in the local content archive: ${name}`);
    }
    const parts = name.split('/');
    if (parts.some((part) => !part || part === '.' || part === '..' || part.includes(':'))) {
      throw new Error(`Unsafe path in the local content archive: ${name}`);
    }
    const destination = path.resolve(stagingRoot, ...parts);
    if (!destination.startsWith(`${path.resolve(stagingRoot)}${path.sep}`)) {
      throw new Error(`Local content archive path escapes its destination: ${name}`);
    }
    await fs.mkdir(path.dirname(destination), { recursive: true });
    await fs.writeFile(destination, contents);
  }

  const stagedRoot = path.join(stagingRoot, 'edge-search-data', revision);
  await prepareReadingQuestions(stagedRoot, questions, readDemoJson);
  if (!(await isPrepared(stagedRoot, revision, manifest.questCount))) {
    throw new Error('The extracted local content did not pass its manifest and task-count checks.');
  }
  await fs.mkdir(path.dirname(targetRoot), { recursive: true });
  try {
    await fs.access(targetRoot);
    throw new Error(`A partial local content folder already exists at ${targetRoot}. Remove it and run the setup command again.`);
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
  }
  await fs.rename(stagedRoot, targetRoot);
  await updateEnvRevision(revision, questions.revision);
  await prunePreviousDemoRevisions();
  console.log(`Prepared the checked-in local content package at ${targetRoot}.`);
} finally {
  if (stagingCreated) await fs.rm(stagingRoot, { recursive: true, force: true });
}

async function prunePreviousDemoRevisions() {
  const realRevisionRoot = await fs.realpath(revisionRoot);
  const realWebRoot = await fs.realpath(webRoot);
  if (realRevisionRoot !== path.join(realWebRoot, 'public', 'local-content', 'edge-search-data')) {
    throw new Error('Refusing to remove old demo content outside the generated content directory.');
  }
  for (const entry of await fs.readdir(revisionRoot, { withFileTypes: true })) {
    if (!entry.isDirectory() || !/^[a-f0-9]{20}$/u.test(entry.name) || entry.name === revision) continue;
    const previous = path.join(realRevisionRoot, entry.name);
    if (await fs.realpath(previous) !== previous) throw new Error('Invalid previous demo content path.');
    await fs.rm(previous, { recursive: true });
    console.log(`Removed superseded local demo content: ${entry.name}`);
  }
}

async function updateEnvRevision(value, questionRevision) {
  let source = await fs.readFile(envFile, 'utf8');
  const revisionLine = /^[\t ]*EXPO_PUBLIC_CONTENT_REVISION[\t ]*=[^\r\n]*/mu;
  if (revisionLine.test(source)) source = source.replace(revisionLine, `EXPO_PUBLIC_CONTENT_REVISION=${value}`);
  else source = `${source.replace(/\s*$/u, '')}\nEXPO_PUBLIC_CONTENT_REVISION=${value}\n`;
  const questionLine = /^[\t ]*EXPO_PUBLIC_READING_QUESTION_REVISION[\t ]*=[^\r\n]*/mu;
  const questionValue = `EXPO_PUBLIC_READING_QUESTION_REVISION=${questionRevision}`;
  if (questionLine.test(source)) source = source.replace(questionLine, questionValue);
  else source = `${source.trimEnd()}\n${questionValue}\n`;
  await fs.writeFile(envFile, source, 'utf8');
}

async function isPrepared(root, expectedRevision, expectedQuestCount) {
  try {
    const [preparedManifest, preparedCatalog] = await Promise.all([
      fs.readFile(path.join(root, 'manifest.json'), 'utf8').then(JSON.parse),
      fs.readFile(path.join(root, 'catalog.json'), 'utf8').then(JSON.parse),
    ]);
    await Promise.all([
      fs.access(path.join(root, 'browser-search', 'worker.js')),
      fs.access(path.join(root, 'study-data', 'word-levels.generated.json')),
      fs.access(path.join(root, 'browser-search', 'search-index', '0000.json.bin')),
    ]);
    return preparedManifest.revision === expectedRevision
      && preparedManifest.questCount === expectedQuestCount
      && preparedCatalog.quests?.length === expectedQuestCount;
  } catch (error) {
    if (error?.code === 'ENOENT' || error instanceof SyntaxError) return false;
    throw error;
  }
}

function isAtOrBefore14(version) {
  const match = /^(\d+)\.(\d+)\.(\d+)$/u.exec(version);
  if (!match) return version === '≤1.4.0';
  const [major, minor, patch] = match.slice(1).map(Number);
  return major < 1 || (major === 1 && (minor < 4 || (minor === 4 && patch === 0)));
}
