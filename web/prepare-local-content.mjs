import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { strFromU8, unzipSync } from 'fflate';
import { loadWebEnvironment } from '../scripts/web-environment.mjs';

const webRoot = path.dirname(fileURLToPath(import.meta.url));
const workspaceRoot = path.resolve(webRoot, '..');
const envFile = path.join(webRoot, '.env.local');
const exampleFile = path.join(webRoot, '.env.example');
const archivePath = path.join(workspaceRoot, 'data', 'local-content-1.4.0.zip');
const publicContentRoot = path.join(webRoot, 'public', 'local-content');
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
if (manifest.revision !== revision || manifest.questCount !== 445
  || !Array.isArray(catalog?.quests) || catalog.quests.length !== manifest.questCount
  || catalog.quests.some((quest) => typeof quest.version !== 'string' || !isAtOrBefore14(quest.version))) {
  throw new Error('The local content archive does not contain the expected task catalog through version 1.4.0.');
}

await updateEnvRevision(revision);
process.env.EXPO_PUBLIC_CONTENT_REVISION = revision;

const targetRoot = path.join(publicContentRoot, 'edge-search-data', revision);
if (await isPrepared(targetRoot, revision, manifest.questCount)) {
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
  console.log(`Prepared the checked-in local content package at ${targetRoot}.`);
} finally {
  if (stagingCreated) await fs.rm(stagingRoot, { recursive: true, force: true });
}

async function updateEnvRevision(value) {
  let source = await fs.readFile(envFile, 'utf8');
  const revisionLine = /^\s*EXPO_PUBLIC_CONTENT_REVISION\s*=.*$/mu;
  if (revisionLine.test(source)) source = source.replace(revisionLine, `EXPO_PUBLIC_CONTENT_REVISION=${value}`);
  else source = `${source.replace(/\s*$/u, '')}\nEXPO_PUBLIC_CONTENT_REVISION=${value}\n`;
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
