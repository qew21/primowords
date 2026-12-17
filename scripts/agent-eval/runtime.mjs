import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, join, posix, resolve } from 'node:path';
import { loadReadingQuestionBank } from '../../web/prepare-reading-questions.mjs';

const root = new URL('../../', import.meta.url);
const requireWeb = createRequire(new URL('web/package.json', root));
const ts = requireWeb('typescript');
const { unzipSync, strFromU8 } = requireWeb('fflate');

export async function createRuntime() {
  const entries = unzipSync(readFileSync(new URL('data/local-content-1.4.0.zip', root)));
  const manifests = Object.keys(entries).filter(name => /^edge-search-data\/[a-f0-9]{20}\/manifest\.json$/.test(name));
  assert.equal(manifests.length, 1, 'Expected one bundled story version');
  const revision = manifests[0].split('/')[1];
  const prefix = 'edge-search-data/' + revision + '/';
  const asset = name => strFromU8(entries[prefix + name]);
  const catalog = JSON.parse(asset('catalog.json'));
  assert.equal(catalog.latestSnapshot, '≤1.4.0');
  assert.equal(catalog.quests.length, 446);
  const bank = await loadReadingQuestionBank(catalog, revision);
  const questions = 'reading-questions/' + bank.revision + '/';
  return loadRuntime(revision, catalog, bank.revision, asset, name =>
    name.startsWith(questions) ? bank.files.get(name.slice(questions.length)) : entries[prefix + name]);
}

// Optional, explicitly supplied local release. Does not replace the pinned ZIP
// or assume that this release includes a compatible reading-question bank.
export function createRetrievalRuntime(directory, packagedWorker) {
  const dir = resolve(directory);
  const revision = basename(dir);
  assert.match(revision, /^[a-f0-9]{20}$/, 'Expected the version directory under edge-search-data');
  const read = name => readFileSync(join(dir, name));
  const catalog = JSON.parse(read('catalog.json'));
  const asset = file => file === 'browser-search/quest-search.js' && !packagedWorker
    ? readFileSync(new URL('web/' + file, root), 'utf8') : read(file).toString('utf8');
  return loadRuntime(revision, catalog, undefined, asset, read);
}

function loadRuntime(revision, catalog, questionRevision, asset, read) {
  const origin = 'https://fixture.invalid';
  const prefix = 'edge-search-data/' + revision + '/';
  async function fetchAsset(path) {
    const url = new URL(path, origin);
    const location = '/local-content/' + prefix;
    assert.ok(url.origin === origin && url.pathname.startsWith(location), 'Only bundled data can be read');
    const name = url.pathname.slice(location.length);
    const entry = read(name);
    assert.ok(entry, 'Missing bundled asset ' + name);
    return new Response(entry);
  }

  // Resolve the same app modules and versioned worker scripts as the Web client,
  // but inject in-memory asset reads. Never initialize browser settings or a cache.
  const modules = new Map([
    ['client/lib/public-client-config', { publicClientConfig: { localMode: true, contentRevision: revision } }],
    ['client/agent/browser-debug-dialogue-ai.web', {}],
    ['client/agent/browser-story-model-cache.web', {}],
    ['client/lib/browser-content-search.web', { searchBrowserContent: async (scope, payload) => {
      if (scope === 'settings') return load('browser-search/game-settings-search.js').searchGameSettings(null, payload);
      assert.equal(scope, 'quests');
      const { loadQuestDataset, readQuestDetail } = load('browser-search/quest-data.js');
      return load('browser-search/quest-search.js').searchQuestCatalog({
        payload, ...await loadQuestDataset(null), loadDetail: readQuestDetail,
      });
    } }],
  ]);
  function load(file) {
    if (modules.has(file)) return modules.get(file);
    if (file === 'client/lib/archive-links.json') return { default: requireWeb('../' + file) };
    if (file === 'shared/archive-categories.json') return { default: requireWeb('../' + file) };
    if (file.startsWith('shared/') || file === 'client/reading/reading-question-schema') return requireWeb('../' + file);
    const worker = file.startsWith('browser-search/');
    const source = worker ? asset(file).replaceAll('import.meta.url', 'assetURL')
      : readFileSync(new URL(file + '.ts', root), 'utf8');
    const { outputText } = ts.transpileModule(source, {
      fileName: worker ? file : file + '.ts',
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, allowJs: true },
    });
    const exports = {};
    modules.set(file, exports);
    const resolve = name => {
      if (name === '@react-native-async-storage/async-storage') return {};
      assert.ok(name.startsWith('.'), 'Unexpected dependency ' + name);
      return load(posix.join(posix.dirname(file), name));
    };
    const evaluate = new Function('exports', 'require', 'process', 'fetch', 'assetURL', outputText);
    evaluate(exports, resolve, { env: { EXPO_PUBLIC_READING_QUESTION_REVISION: questionRevision } },
      fetchAsset, origin + '/local-content/' + prefix + file);
    return exports;
  }

  return {
    revision, questionRevision, through: catalog.latestSnapshot,
    ...load('client/agent/story-agent'),
    ...load('client/agent/story-model-cost'),
    ...load('client/agent/model-services'),
    ...load('client/agent/reading-question-bank.web'),
    ...load('client/agent/browser-agent'),
  };
}
