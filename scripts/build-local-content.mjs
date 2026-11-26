import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync, gunzipSync } from 'node:zlib';

const workspaceRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const distRoot = path.join(workspaceRoot, 'dist');
const sourcePackageRoot = (process.env.CONTENT_PACKAGE_DIR?.trim() || process.env.EDGEONE_OUTPUT_DIR?.trim())
  ? path.resolve(process.env.CONTENT_PACKAGE_DIR?.trim() || process.env.EDGEONE_OUTPUT_DIR.trim())
  : path.resolve(workspaceRoot, '..', 'edgeone-search-deploy');
const outputRoot = process.env.LOCAL_CONTENT_OUTPUT_DIR?.trim()
  ? path.resolve(process.env.LOCAL_CONTENT_OUTPUT_DIR)
  : path.join(distRoot, 'web-local-content');
const stagingRoot = `${outputRoot}.staging-${process.pid}`;
const fallbackLocalVersion = '≤1.4.0';

function isAtOrBefore14(version) {
  if (version === fallbackLocalVersion) return true;
  const match = /^(\d+)\.(\d+)\.(\d+)$/u.exec(version);
  if (!match) return false;
  const [major, minor, patch] = match.slice(1).map(Number);
  return major < 1 || (major === 1 && minor < 4)
    || (major === 1 && minor === 4 && patch === 0);
}

function assertInDist(candidate, label) {
  const relative = path.relative(distRoot, candidate);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error(`Refusing to write ${label} outside dist/: ${candidate}`);
  }
}

async function readJson(filename, label) {
  try {
    return JSON.parse(await fs.readFile(filename, 'utf8'));
  } catch (error) {
    throw new Error(`Required local content is missing or invalid: ${label} (${filename})`, { cause: error });
  }
}

async function copyFile(sourceRoot, targetRoot, relativePath) {
  const source = path.join(sourceRoot, relativePath);
  const target = path.join(targetRoot, relativePath);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.copyFile(source, target);
}

async function writeJson(root, relativePath, value) {
  const filename = path.join(root, relativePath);
  await fs.mkdir(path.dirname(filename), { recursive: true });
  await fs.writeFile(filename, `${JSON.stringify(value)}\n`, 'utf8');
}

async function updateLocalEnvironment(revision) {
  const filename = path.join(workspaceRoot, 'web', '.env.local');
  const values = new Map([
    ['EXPO_PUBLIC_LOCAL_MODE', 'true'],
    ['EXPO_PUBLIC_CONTENT_BASE_URL', ''],
    ['EXPO_PUBLIC_CONTENT_REVISION', revision],
  ]);
  let lines = [];
  try {
    lines = (await fs.readFile(filename, 'utf8')).replace(/^\uFEFF/u, '').split(/\r?\n/u);
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
  }
  const seen = new Set();
  const nextLines = lines.map((line) => {
    const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(line);
    if (!match || !values.has(match[1])) return line;
    seen.add(match[1]);
    return `${match[1]}=${values.get(match[1])}`;
  }).filter((line) => {
    const name = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(line)?.[1];
    return ![
      'EXPO_PUBLIC_EDGE_CONTENT_BASE_URL',
      'EXPO_PUBLIC_EDGE_CONTENT_REVISION',
      'LOCAL_CONTENT_OUTPUT_DIR',
    ].includes(name);
  }).filter((line, index, all) => line !== '' || index < all.length - 1);
  for (const [name, value] of values) if (!seen.has(name)) nextLines.push(`${name}=${value}`);
  await fs.writeFile(filename, `${nextLines.join('\n').replace(/\n+$/u, '')}\n`, 'utf8');
}

assertInDist(outputRoot, 'local package');
const sourceContentRoot = path.join(sourcePackageRoot, 'edge-search-data');
const [sourceRevision, ...otherRevisions] = await fs.readdir(sourceContentRoot);
if (!/^[a-f0-9]{20}$/u.test(sourceRevision) || otherRevisions.length) {
  throw new Error(`Expected one complete versioned content package under ${sourceContentRoot}.`);
}

const sourceRoot = path.join(sourceContentRoot, sourceRevision);
const [sourceManifest, sourceCatalog, sourceVersions, sourceAudioPresence, sourceSearchManifest] = await Promise.all([
  readJson(path.join(sourceRoot, 'manifest.json'), 'source manifest'),
  readJson(path.join(sourceRoot, 'catalog.json'), 'source task catalog'),
  readJson(path.join(sourceRoot, 'versions.json'), 'source version catalog'),
  readJson(path.join(sourceRoot, 'audio-presence.json'), 'source audio availability'),
  readJson(path.join(sourceRoot, 'browser-search', 'manifest.json'), 'source browser search manifest'),
]);
if (sourceManifest.revision !== sourceRevision || sourceCatalog.schemaVersion !== 1
  || !Array.isArray(sourceCatalog.quests) || !Array.isArray(sourceVersions.versions)
  || !Array.isArray(sourceAudioPresence.questIds) || sourceSearchManifest.revision !== sourceRevision) {
  throw new Error('Source content package does not contain matching task and search catalogs.');
}
if (sourceAudioPresence.questIds.some((id) => !Number.isSafeInteger(id) || id <= 0)
  || new Set(sourceAudioPresence.questIds).size !== sourceAudioPresence.questIds.length) {
  throw new Error('Source task voice availability data is invalid.');
}

const localQuests = sourceCatalog.quests
  .filter((quest) => quest && typeof quest.version === 'string' && isAtOrBefore14(quest.version))
  .sort((left, right) => left.id - right.id);
if (!localQuests.length) throw new Error(`Source package has no tasks at or before ${fallbackLocalVersion}.`);
const allowedIds = new Set(localQuests.map((quest) => quest.id));
if (allowedIds.size !== localQuests.length) throw new Error('Source task catalog contains duplicate local task IDs.');
const versionCounts = new Map();
for (const quest of localQuests) versionCounts.set(quest.version, (versionCounts.get(quest.version) ?? 0) + 1);
const versions = sourceVersions.versions
  .filter((item) => versionCounts.has(item.version))
  .map((item) => ({ ...item, questCount: versionCounts.get(item.version) }));
if (versions.length !== versionCounts.size) throw new Error('The source version catalog does not cover every task at or before 1.4.');
const latestSnapshot = versions[0]?.version ?? fallbackLocalVersion;

const detailEntries = await Promise.all(localQuests.map(async (quest) => {
  const relativePath = `quests/${quest.id}.json`;
  const detail = await readJson(path.join(sourceRoot, relativePath), `task ${quest.id}`);
  if (detail.id !== quest.id || !Array.isArray(detail.dialogue) || !Array.isArray(detail.steps)) {
    throw new Error(`Source task detail is invalid: ${quest.id}.`);
  }
  return { quest, relativePath, detail };
}));
const voicedQuestIds = new Set(sourceAudioPresence.questIds.filter((id) => allowedIds.has(id)));
const browserSearchSourceRoot = path.join(workspaceRoot, 'web', 'browser-search');
const browserSearchSourceFiles = (await fs.readdir(browserSearchSourceRoot, { withFileTypes: true }))
  .filter((entry) => entry.isFile() && entry.name.endsWith('.js'))
  .map((entry) => entry.name)
  .sort();
if (!browserSearchSourceFiles.length) throw new Error(`Browser search worker source is missing: ${browserSearchSourceRoot}`);
const browserSearchSourceHash = createHash('sha256');
for (const fileName of browserSearchSourceFiles) {
  browserSearchSourceHash.update(fileName).update('\0').update(await fs.readFile(path.join(browserSearchSourceRoot, fileName))).update('\0');
}

const revision = createHash('sha256')
  .update(`web-open-source-local-content-v5\0${browserSearchSourceHash.digest('hex')}\0${sourceRevision}\0${[...allowedIds].join(',')}\0${[...voicedQuestIds].join(',')}`)
  .digest('hex')
  .slice(0, 20);
const stagedContentRoot = path.join(stagingRoot, 'edge-search-data', revision);
await fs.rm(stagingRoot, { recursive: true, force: true });
await fs.mkdir(stagedContentRoot, { recursive: true });

const catalog = {
  ...sourceCatalog,
  latestSnapshot,
  versions: versions.map(({ version, date, addedCount }) => ({ version, date, addedCount })),
  quests: localQuests.map((quest) => ({ ...quest, hasAudio: voicedQuestIds.has(quest.id) })),
};
const manifest = {
  ...sourceManifest,
  revision,
  latestSnapshot,
  questCount: localQuests.length,
};
const versionFile = {
  generatedAt: sourceVersions.generatedAt,
  latestSnapshot,
  versions,
};
await Promise.all([
  writeJson(stagedContentRoot, 'manifest.json', manifest),
  writeJson(stagedContentRoot, 'catalog.json', catalog),
  writeJson(stagedContentRoot, 'versions.json', versionFile),
]);

await Promise.all(detailEntries.map(({ relativePath }) => copyFile(sourceRoot, stagedContentRoot, relativePath)));

for (const directory of ['study-data', 'word-audio', 'voices']) {
  await fs.cp(path.join(sourceRoot, directory), path.join(stagedContentRoot, directory), { recursive: true, errorOnExist: true });
}
for (const filename of ['settings.json', 'settings-catalog.json']) {
  await copyFile(sourceRoot, stagedContentRoot, filename);
}
const sourceBrowserRoot = path.join(sourceRoot, 'browser-search');
const stagedBrowserRoot = path.join(stagedContentRoot, 'browser-search');
await fs.cp(sourceBrowserRoot, stagedBrowserRoot, { recursive: true, errorOnExist: true });
await fs.cp(browserSearchSourceRoot, stagedBrowserRoot, { recursive: true, force: true });
const searchManifest = { ...sourceSearchManifest, revision, latestSnapshot, questCount: localQuests.length, searchShards: ['search-index/0000.json'] };
const searchEntries = new Map();
for (const shardName of sourceSearchManifest.searchShards) {
  const bytes = await fs.readFile(path.join(sourceBrowserRoot, `${shardName}.bin`));
  const shard = JSON.parse(gunzipSync(bytes).toString('utf8'));
  if (shard.schemaVersion !== 1 || !Array.isArray(shard.quests)) throw new Error(`Invalid source quest search shard: ${shardName}`);
  for (const entry of shard.quests) {
    if (allowedIds.has(entry.id)) {
      if (searchEntries.has(entry.id)) throw new Error(`Duplicate quest search entry: ${entry.id}`);
      searchEntries.set(entry.id, { ...entry, hasAudio: voicedQuestIds.has(entry.id) });
    }
  }
}
if (searchEntries.size !== allowedIds.size) {
  throw new Error(`Filtered task search index has ${searchEntries.size} entries; expected ${allowedIds.size}.`);
}
const searchIndexRoot = path.join(stagedBrowserRoot, 'search-index');
await fs.rm(searchIndexRoot, { recursive: true, force: true });
await fs.mkdir(searchIndexRoot, { recursive: true });
await fs.writeFile(path.join(searchIndexRoot, '0000.json.bin'), gzipSync(JSON.stringify({ schemaVersion: 1, quests: [...searchEntries.values()] }), { level: 9 }));
await writeJson(stagedBrowserRoot, 'manifest.json', searchManifest);
await fs.writeFile(path.join(stagedBrowserRoot, 'content-revision.js'), `export const WEB_CONTENT_REVISION = '${revision}';\n`, 'utf8');

await fs.writeFile(path.join(stagingRoot, 'README-local-content.txt'), [
  'Local Web content package',
  `Revision: ${revision}`,
  `Latest task version: ${latestSnapshot}`,
  `Task count: ${localQuests.length}`,
  'Contains only tasks at or before version 1.4.0.',
  'Task dialogue without bundled recordings uses browser speech synthesis.',
].join('\n') + '\n', 'utf8');

assertInDist(outputRoot, 'local package');
await fs.rm(outputRoot, { recursive: true, force: true });
await fs.rename(stagingRoot, outputRoot);
await updateLocalEnvironment(revision);
console.log(`Local content package: ${outputRoot}`);
console.log(`Revision: ${revision}; tasks: ${localQuests.length}; latest task version: ${latestSnapshot}`);
