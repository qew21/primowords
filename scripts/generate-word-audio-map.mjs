import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadBundledWordAudioIndex } from './vocabulary-audio.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const audioDir = path.resolve(root, 'mobile/assets/word-audio');
const output = path.resolve(root, 'mobile/lib/bundled-word-audio.generated.native.ts');
const webOutput = path.resolve(root, 'client/lib/bundled-word-audio.generated.ts');
const packOutput = path.resolve(root, 'mobile/assets/generated/word-audio.pack');
const wordsOutput = path.resolve(root, 'mobile/data/bundled-word-audio-words.generated.json');
const serverIndexPath = path.resolve(root, 'shared/vocabulary-audio-server-index.generated.json');
await mkdir(path.dirname(packOutput), { recursive: true });
await mkdir(path.dirname(webOutput), { recursive: true });
const serverIndex = JSON.parse(await readFile(serverIndexPath, 'utf8'));
if (serverIndex?.schemaVersion !== 1 || !serverIndex.entries || typeof serverIndex.entries !== 'object' || Array.isArray(serverIndex.entries)) {
  throw new Error(`Invalid server word-audio index: ${serverIndexPath}`);
}
const serverOnlyFiles = new Set(Object.values(serverIndex.entries).map((name) => String(name).toLowerCase()));
const allFiles = (await readdir(audioDir)).filter((name) => name.toLowerCase().endsWith('.mp3')).sort();
const trackedAudioFiles = new Set(
  execFileSync('git', ['ls-files', '--', 'mobile/assets/word-audio'], { cwd: root, encoding: 'utf8' })
    .split(/\r?\n/)
    .filter(Boolean)
    .filter((filename) => /\.mp3$/i.test(filename))
    .map((filename) => path.basename(filename).toLowerCase()),
);
if (!trackedAudioFiles.size) throw new Error('No tracked local word-audio files were found; refusing to generate an empty bundle.');
const allFileNames = new Set(allFiles.map((name) => name.toLowerCase()));
const missingTrackedFiles = [...trackedAudioFiles].filter((name) => !allFileNames.has(name));
if (missingTrackedFiles.length) {
  throw new Error(`Found ${missingTrackedFiles.length} tracked APK audio files missing from ${audioDir} (${missingTrackedFiles.slice(0, 5).join(', ')}).`);
}
const indexedBundledFiles = [...trackedAudioFiles].filter((name) => serverOnlyFiles.has(name));
if (indexedBundledFiles.length) {
  throw new Error(
    `Server audio index contains ${indexedBundledFiles.length} APK-bundled legacy audio files (${indexedBundledFiles.slice(0, 5).join(', ')}). ` +
    'Remove those legacy entries from the server index; the APK audio bundle must remain unchanged.',
  );
}
const untrackedFiles = allFiles.filter((name) => !trackedAudioFiles.has(name.toLowerCase()));
const unindexedServerFiles = untrackedFiles.filter((name) => !serverOnlyFiles.has(name.toLowerCase()));
if (unindexedServerFiles.length) {
  const sample = unindexedServerFiles.slice(0, 5).join(', ');
  throw new Error(
    `Found ${unindexedServerFiles.length} untracked word-audio files that are neither bundled nor indexed for server delivery (${sample}). ` +
    'Prepare and index these files on the server before generating the mobile audio bundle.',
  );
}
const files = allFiles.filter((name) => trackedAudioFiles.has(name.toLowerCase()));
if (files.some((name) => !/^[A-Za-z0-9_][A-Za-z0-9_.-]*\.mp3$/.test(name))
  || new Set(files.map((name) => name.toLowerCase())).size !== files.length) {
  throw new Error('Bundled word audio filenames must be safe, unique MP3 basenames.');
}
// Use the same headword mapping as study-card generation, including legacy
// timestamp suffixes and explicit source-manifest mappings. Server-only audio
// must never appear in the native local lookup.
const audioByWord = await loadBundledWordAudioIndex(audioDir);
const bundledWords = Object.fromEntries([...audioByWord]
  .filter(([, entry]) => trackedAudioFiles.has(entry.filename.toLowerCase()))
  .map(([word, entry]) => [word, entry.filename]));
if (Object.keys(bundledWords).length !== files.length) {
  throw new Error('Bundled word-audio headword index does not cover every bundled file.');
}
const quote = (value) => JSON.stringify(value);
const payloads = [];
const readBatchSize = 64;
for (let start = 0; start < files.length; start += readBatchSize) {
  const batch = files.slice(start, start + readBatchSize);
  payloads.push(...await Promise.all(batch.map(async (name) => ({
    name,
    bytes: await readFile(path.join(audioDir, name)),
  }))));
}
const bundledWordAudio = {};
let payloadOffset = 0;
for (const item of payloads) {
  if (!item.bytes.length) throw new Error(`Bundled word audio is empty: ${item.name}`);
  bundledWordAudio[item.name] = [payloadOffset, item.bytes.length];
  payloadOffset += item.bytes.length;
}
const indexBytes = Buffer.from(JSON.stringify(bundledWordAudio), 'utf8');
const header = Buffer.allocUnsafe(12);
header.write('PWAUD001', 0, 'ascii');
header.writeUInt32LE(indexBytes.length, 8);
const pack = Buffer.concat([header, indexBytes, ...payloads.map((item) => item.bytes)]);
const packSha256 = createHash('sha256').update(pack).digest('hex');
const packRevision = packSha256.slice(0, 16);
await writeFile(packOutput, pack);
await mkdir(path.dirname(wordsOutput), { recursive: true });
await writeFile(wordsOutput, `${JSON.stringify({ schemaVersion: 1, words: bundledWords }, null, 2)}\n`, 'utf8');
const lines = [
  '// Generated by scripts/generate-word-audio-map.mjs. Do not edit manually.',
  '/* eslint-disable @typescript-eslint/no-require-imports */',
  "import { createBundledWordAudioStore } from './bundled-word-audio-install.native';",
  '',
  `const bundledWordAudio: Record<string, [number, number]> = ${JSON.stringify(bundledWordAudio)};`,
  `const BUNDLED_WORD_AUDIO_REVISION = ${quote(packRevision)};`,
  `const bundledWordAudioPack = require(${quote('../assets/generated/word-audio.pack')});`,
  `const store = createBundledWordAudioStore({ assetId: bundledWordAudioPack, revision: BUNDLED_WORD_AUDIO_REVISION, index: bundledWordAudio, sha256: '${packSha256}', bytes: ${pack.byteLength} });`,
  'export const initializeBundledWordAudio = store.initialize;',
  'export const getBundledWordAudioUri = store.getUri;',
  '',
];
await writeFile(output, `${lines.join('\n')}\n`, 'utf8');
await writeFile(
  webOutput,
  [
    '// Generated by scripts/generate-word-audio-map.mjs. Do not edit manually.',
    "import wordAudioWords from '../../mobile/data/bundled-word-audio-words.generated.json';",
    "import { publicClientConfig } from './public-client-config';",
    '',
    'const CONTENT_REVISION = publicClientConfig.contentRevision;',
    'const bundledFiles = new Set(Object.values(wordAudioWords.words));',
    '',
    'export function initializeBundledWordAudio() {',
    '  return Promise.resolve();',
    '}',
    '',
    'export async function getBundledWordAudioUri(filename: string) {',
    '  if (!bundledFiles.has(filename)) return null;',
    "  if (!CONTENT_REVISION) throw new Error('静态内容版本未配置，请重新生成匹配的 Web 内容。');",
    '  return `/edge-search-data/${CONTENT_REVISION}/word-audio/${encodeURIComponent(filename)}`;',
    '}',
    '',
  ].join('\n'),
  'utf8',
);
console.log(`Generated ${files.length} bundled word audio entries; excluded ${allFiles.length - files.length} server-only entries.`);
