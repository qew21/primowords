import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { zipSync } from 'fflate';

const webRoot = path.dirname(fileURLToPath(import.meta.url));
const workspaceRoot = path.resolve(webRoot, '..');
const generatedRoot = path.join(workspaceRoot, 'dist', 'web-local-content', 'edge-search-data');
const archivePath = path.join(workspaceRoot, 'data', 'local-content-1.4.0.zip');
const revisions = await fs.readdir(generatedRoot, { withFileTypes: true });
const revisionDirectories = revisions.filter((entry) => entry.isDirectory());
if (revisionDirectories.length !== 1 || revisions.some((entry) => !entry.isDirectory())) {
  throw new Error(`Expected one generated local content revision under ${generatedRoot}.`);
}

const revision = revisionDirectories[0].name;
if (!/^[a-f0-9]{20}$/u.test(revision)) throw new Error(`Invalid local content revision: ${revision}`);
const sourceRoot = path.join(generatedRoot, revision);
const manifest = JSON.parse(await fs.readFile(path.join(sourceRoot, 'manifest.json'), 'utf8'));
const catalog = JSON.parse(await fs.readFile(path.join(sourceRoot, 'catalog.json'), 'utf8'));
if (manifest.revision !== revision || manifest.questCount !== 445
  || !Array.isArray(catalog.quests) || catalog.quests.length !== manifest.questCount
  || catalog.quests.some((quest) => typeof quest.version !== 'string' || !isAtOrBefore14(quest.version))) {
  throw new Error('Generated local content must contain a matching catalog of tasks through version 1.4.0.');
}

const entries = {};
async function addFiles(directory, relative = '') {
  const children = await fs.readdir(directory, { withFileTypes: true });
  for (const child of children) {
    const childRelative = path.posix.join(relative, child.name);
    const source = path.join(directory, child.name);
    if (child.isSymbolicLink()) throw new Error(`Local content cannot include symlinks: ${source}`);
    if (child.isDirectory()) {
      await addFiles(source, childRelative);
    } else if (child.isFile()) {
      const archiveName = `edge-search-data/${revision}/${childRelative}`;
      entries[archiveName] = await fs.readFile(source);
    } else {
      throw new Error(`Unexpected local content entry: ${source}`);
    }
  }
}

function isAtOrBefore14(version) {
  const match = /^(\d+)\.(\d+)\.(\d+)$/u.exec(version);
  if (!match) return version === '≤1.4.0';
  const [major, minor, patch] = match.slice(1).map(Number);
  return major < 1 || (major === 1 && (minor < 4 || (minor === 4 && patch === 0)));
}

await addFiles(sourceRoot);
const zipped = zipSync(entries, { level: 6 });
await fs.mkdir(path.dirname(archivePath), { recursive: true });
const temporaryPath = `${archivePath}.tmp`;
await fs.writeFile(temporaryPath, zipped);
await fs.rename(temporaryPath, archivePath);
const digest = createHash('sha256').update(zipped).digest('hex');
console.log(`Packaged ${Object.keys(entries).length} local content files.`);
console.log(`Revision: ${revision}; archive: ${archivePath}; SHA-256: ${digest}`);
