import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { validateReadingQuestions } from '../client/agent/reading-question-schema.js';

const sourceRoot = new URL('../client/agent/reading-questions/', import.meta.url);

// The source directory also contains later releases. Only the root manifest
// belongs to this demo, and each entry must match the packaged quest.
export async function loadReadingQuestionBank(catalog, revision, exportedDirectory) {
  const manifest = JSON.parse(await fs.readFile(new URL('manifest.json', sourceRoot), 'utf8'));
  if (manifest.schemaVersion !== 1 || manifest.source?.revision !== revision
    || manifest.source.snapshot !== catalog.latestSnapshot
    || manifest.tasks?.length !== catalog.quests.length || manifest.totals?.catalogTaskCount !== catalog.quests.length) {
    throw new Error('The reading question manifest does not match the local content package.');
  }
  const catalogById = new Map(catalog.quests.map(quest => [quest.id, quest]));
  const files = new Map();
  for (const task of manifest.tasks) {
    const id = task.questId;
    const quest = catalogById.get(id);
    if (!catalogById.delete(id)) throw new Error(`Unknown or duplicate reading quest ${id}.`);
    if (task.version !== quest.version || task.title !== quest.title.en || task.sourceDialogueCount !== quest.dialogueCount
      || !Number.isSafeInteger(task.englishDialogueCount) || task.englishDialogueCount < 0
      || task.englishDialogueCount > task.sourceDialogueCount) {
      throw new Error(`Reading question source mismatch for quest ${id}.`);
    }
    if (task.englishDialogueCount <= 10) {
      if (task.status !== 'skipped_short' || task.skipReason !== 'english_dialogue_count_lte_10' || task.questionFile) {
        throw new Error(`Incorrect short quest entry for ${id}.`);
      }
      continue;
    }
    if (task.status !== 'included' || task.questionFile !== `en/${id}.json`) {
      throw new Error(`Missing reading questions for quest ${id}.`);
    }
    const name = `${id}.json`;
    const file = exportedDirectory ? path.join(exportedDirectory, name) : new URL(task.questionFile, sourceRoot);
    const data = await fs.readFile(file, 'utf8');
    files.set(name, exportedDirectory ? data : JSON.stringify(JSON.parse(data)));
  }
  if (files.size !== manifest.totals.includedTaskCount || files.size !== manifest.totals.eligibleTaskCount
    || files.size * 6 !== manifest.totals.questionCount
    || catalog.quests.length - files.size !== manifest.totals.skippedShortTaskCount) {
    throw new Error('Reading question totals disagree with the packaged quests.');
  }
  const hash = createHash('sha256').update(JSON.stringify(manifest));
  for (const [name, data] of files) hash.update(name).update(data);
  return { revision: hash.digest('hex').slice(0, 20), files, tasks: manifest.tasks };
}

export async function prepareReadingQuestions(contentRoot, bank, readDemoJson) {
  const root = path.join(contentRoot, 'reading-questions');
  const target = path.join(root, bank.revision);
  await fs.mkdir(root, { recursive: true });
  const existing = await fs.readdir(root, { withFileTypes: true });
  if (!existing.some(entry => entry.name === bank.revision)) {
    // Validate evidence once per versioned package. Subsequent exports compare
    // the prepared files with the authored sets without parsing quest dialogue.
    for (const task of bank.tasks) {
      const quest = readDemoJson(`quests/${task.questId}.json`);
      const englishCount = quest.dialogue.filter(line => line.text.en.trim()).length;
      if (quest.id !== task.questId || task.sourceDialogueCount !== quest.dialogue.length
        || task.englishDialogueCount !== englishCount) {
        throw new Error(`Reading question dialogue mismatch for quest ${task.questId}.`);
      }
      if (task.status === 'included') {
        validateReadingQuestions(JSON.parse(bank.files.get(`${quest.id}.json`)), quest);
      }
    }
    const staging = await fs.mkdtemp(path.join(root, '.staging-'));
    try {
      for (const [name, data] of bank.files) await fs.writeFile(path.join(staging, name), data);
      await fs.rename(staging, target);
    } finally {
      await fs.rm(staging, { recursive: true, force: true });
    }
  } else {
    for (const [name, data] of bank.files) {
      const file = path.join(target, name);
      if (await fs.readFile(file, 'utf8') !== data) throw new Error(`Invalid prepared reading questions at ${file}.`);
    }
  }
  if ((await fs.readdir(target)).length !== bank.files.size) {
    throw new Error('The prepared reading question directory contains unexpected files.');
  }
  for (const entry of existing) {
    if (entry.isDirectory() && /^[a-f0-9]{20}$/.test(entry.name) && entry.name !== bank.revision) {
      await fs.rm(path.join(root, entry.name), { recursive: true });
    }
  }
  console.log(`Verified ${bank.files.size} reading question sets (${bank.revision}).`);
}

export async function verifyExportedReadingQuestions(contentRoot, catalog, revision, questionRevision) {
  if (!/^[a-f0-9]{20}$/.test(questionRevision)) throw new Error('Missing reading question revision.');
  const root = path.join(contentRoot, 'reading-questions');
  const directories = await fs.readdir(root);
  if (directories.length !== 1 || directories[0] !== questionRevision) {
    throw new Error('The exported reading question package is stale. Run npm run export again.');
  }
  const directory = path.join(root, questionRevision);
  const exported = await loadReadingQuestionBank(catalog, revision, directory);
  if (exported.revision !== questionRevision || (await fs.readdir(directory)).length !== exported.files.size) {
    throw new Error('The exported reading question files did not match the prepared question package.');
  }
}
