import { unzip, unzipSync, type Unzipped } from 'fflate';
import { deserializeDatabaseAsync } from 'expo-sqlite';
import { detectMapping, MAX_CARDS, type PersonalGroup, type PersonalImport } from './personal-deck';
import {
  expandAnkiFrame, packageVersion, readModernMedia, readModernModels, verifyModernMedia,
  type AnkiModel, type MediaEntry,
} from './personal-deck-modern';

const MiB = 1024 * 1024;
const formats = new Map([
  ['mp3', 'audio/mpeg'], ['wav', 'audio/wav'], ['ogg', 'audio/ogg'], ['opus', 'audio/ogg'],
  ['m4a', 'audio/mp4'], ['aac', 'audio/aac'], ['jpeg', 'image/jpeg'], ['jpg', 'image/jpeg'],
  ['png', 'image/png'], ['webp', 'image/webp'], ['gif', 'image/gif'],
]);
const legacyExportHint = '请在 Anki 中勾选「支持旧版本」重新导出牌组，或使用 UTF-8 制表符文本。';

type AnkiRecord = { id: string; mid: string; ord: number; flds: string; tags: string };

function parseObject<T>(json: string, label: string) {
  let value: unknown;
  try { value = JSON.parse(json); } catch { throw new Error(label + '损坏。' + legacyExportHint); }
  if (!value || Array.isArray(value) || typeof value !== 'object') throw new Error(label + '格式错误。' + legacyExportHint);
  return value as Record<string, T>;
}

async function readGroups(bytes: Uint8Array, warnings: string[], modern: boolean) {
  if (new TextDecoder().decode(bytes.subarray(0, 16)) !== 'SQLite format 3\u0000') throw new Error('找不到有效的 Anki 数据库。' + legacyExportHint);
  // Anki 26.11 exports standalone schema-18 snapshots with WAL header bytes.
  // Only change our in-memory copy, per https://sqlite.org/c3ref/deserialize.html.
  if (bytes[18] === 2 && bytes[19] === 2) bytes[18] = bytes[19] = 1;
  const db = await deserializeDatabaseAsync(bytes, { useNewConnection: true });
  try {
    await db.execAsync('PRAGMA trusted_schema = OFF; PRAGMA query_only = ON;');
    const tables = await db.getAllAsync<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('notes', 'cards', 'col', 'notetypes', 'fields', 'templates') AND sql NOT LIKE 'CREATE VIRTUAL TABLE%'",
    );
    const required = modern ? ['notes', 'cards', 'col', 'notetypes', 'fields', 'templates'] : ['notes', 'cards', 'col'];
    if (!required.every(name => tables.some(row => row.name === name))) throw new Error('Anki 牌组缺少笔记、卡片或模板表。' + legacyExportHint);
    let models: Record<string, AnkiModel>;
    if (modern) models = await readModernModels(db);
    else {
      const col = await db.getFirstAsync<{ models: string }>('SELECT models FROM col LIMIT 1');
      if (!col?.models) throw new Error('Anki 牌组缺少字段说明。' + legacyExportHint);
      models = parseObject<AnkiModel>(col.models, 'Anki 字段说明');
    }
    const size = await db.getFirstAsync<{ count: number }>('SELECT COUNT(*) AS count FROM cards');
    if (!size?.count) throw new Error('牌组没有卡片。');
    if (size.count > MAX_CARDS) throw new Error('单次最多导入 5 万张卡，请拆分牌组。');
    const groups = new Map<string, PersonalGroup>();
    let lastId = '0', count = 0;
    // Keyset pagination limits structured clones between the Expo SQLite worker and the tab.
    while (count < size.count) {
      const rows = await db.getAllAsync<AnkiRecord>(
        'SELECT CAST(c.id AS TEXT) AS id, CAST(n.mid AS TEXT) AS mid, c.ord, n.flds, n.tags ' +
        'FROM cards c JOIN notes n ON n.id = c.nid WHERE c.id > CAST(? AS INTEGER) ORDER BY c.id LIMIT 500', lastId,
      );
      if (!rows.length) throw new Error('Anki 卡片与笔记数量不匹配，请修复原牌组。');
      for (const row of rows) {
        const model = Object.hasOwn(models, row.mid) && models[row.mid];
        if (!model || !Array.isArray(model.flds) || !model.flds.length || !Number.isInteger(row.ord) || row.ord < 0) {
          throw new Error('卡片 ' + row.id + ' 找不到有效的笔记类型。' + legacyExportHint);
        }
        const fields = row.flds.split('\x1f');
        const cloze = model.type === 1;
        const templateIndex = cloze ? 0 : row.ord;
        const key = row.mid + '/' + templateIndex;
        let group = groups.get(key);
        if (!group) {
          const template = model.tmpls?.[templateIndex];
          let columns = model.flds.map(field => field.name);
          if (columns.some(name => !name || typeof name !== 'string')) throw new Error('笔记字段名称缺失，请重新导出。');
          if (columns.length !== fields.length) {
            // Older generated vocabulary decks reused an Anki model with fewer fields.
            columns = fields.map((_, i) => '第 ' + (i + 1) + ' 列');
            warnings.push(model.name + ' 的字段数量与模板不一致，请按列号确认映射。');
          }
          const mapping = detectMapping(columns);
          const question = template?.qfmt?.match(/\{\{(?:[^{}:]*:)*([^{}:]+)\}\}/)?.[1];
          const reverse = templateIndex > 0 && columns[mapping.back] === question;
          if (reverse) [mapping.front, mapping.back] = [mapping.back, mapping.front];
          if (cloze && question && columns.includes(question)) mapping.front = columns.indexOf(question);
          group = { name: [model.name, template?.name].filter(Boolean).join(' · '), columns, mapping, rows: [] };
          groups.set(key, group);
        }
        while (fields.length > group.columns.length) group.columns.push('第 ' + (group.columns.length + 1) + ' 列');
        group.rows.push({ id: row.id, fields, tags: row.tags?.trim(), cloze: cloze ? row.ord + 1 : undefined });
      }
      lastId = rows[rows.length - 1].id;
      count += rows.length;
    }
    return [...groups.values()];
  } finally {
    await db.closeAsync();
  }
}

async function extractMedia(bytes: Uint8Array, index: Map<string, MediaEntry>, names: Set<string>) {
  const requested = new Map<string, { filename: string; mime: string }>();
  const hint = '请检查原始媒体或取消「导入媒体」后重试。';
  for (const filename of names) {
    const mime = formats.get(filename.split('.').pop()!.toLowerCase());
    if (!mime) throw new Error('不支持媒体「' + filename.slice(0, 80) + '」。' + hint);
    const item = index.get(filename);
    if (!item) throw new Error('牌组未包含「' + filename.slice(0, 80) + '」。' + hint);
    requested.set(item.key, { filename, mime });
  }
  let total = 0;
  const result = new Map<string, Blob>();
  const media = unzipSync(bytes, { filter({ name, originalSize }) {
    const item = requested.get(name);
    if (!item) return false;
    const actual = index.get(item.filename)!.size ?? originalSize;
    total += actual;
    if (!originalSize || originalSize > 17 * MiB || actual > 16 * MiB || total > 256 * MiB) throw new Error('媒体为空或超过限制（单个 16 MB、合计 256 MB）。' + hint);
    return true;
  } });
  for (const [key, { filename, mime }] of requested) {
    if (!media[key]?.length) throw new Error('媒体缺失「' + filename + '」。' + hint);
    const info = index.get(filename)!;
    const data = info.sha1 ? await verifyModernMedia(media[key], info) : media[key];
    result.set(filename, new Blob([new Uint8Array(data)], { type: mime }));
    delete media[key];
  }
  return result;
}

export async function parsePersonalApkg(bytes: Uint8Array): Promise<PersonalImport> {
  if (bytes.length < 22 || bytes.length > 256 * MiB) throw new Error('请选择有效的 APKG 文件（最大 256 MB）。');
  const sizes = new Map<string, number>();
  unzipSync(bytes, { filter({ name, size, originalSize, compression }) {
    if (sizes.has(name) || sizes.size >= 60000 || size > bytes.length || (compression === 0 && size !== originalSize)) {
      throw new Error('APKG 文件清单异常或超过 6 万个条目，请检查原文件。');
    }
    sizes.set(name, originalSize);
    return false;
  } });
  // New Anki packages may also contain a placeholder .anki2 with a single upgrade notice.
  const modern = sizes.has('collection.anki21b');
  const database = modern ? 'collection.anki21b' : sizes.has('collection.anki21') ? 'collection.anki21' : 'collection.anki2';
  const version = modern ? 3 : sizes.has('collection.anki21') ? 2 : 1;
  if (sizes.has(database + '-wal') || (sizes.get('meta') ?? 0) > 1024) throw new Error('Anki 导出包不完整。' + legacyExportHint);
  if (!sizes.get(database)) throw new Error('未找到 Anki 数据库。' + legacyExportHint);
  if (sizes.get(database)! > 128 * MiB || (sizes.get('media') ?? 0) > 8 * MiB) throw new Error('Anki 数据库超过 128 MB 或媒体目录超过 8 MB，请拆分牌组。');
  const files = await new Promise<Unzipped>((resolve, reject) => {
    unzip(bytes, { filter: file => file.name === database || file.name === 'media' || file.name === 'meta' },
      (error, data) => error ? reject(error) : resolve(data));
  });
  if ((modern && !files.meta) || (files.meta && packageVersion(files.meta) !== version)) {
    throw new Error('Anki 导出包版本与数据库不匹配。' + legacyExportHint);
  }
  let media = new Map<string, MediaEntry>();
  if (modern) {
    if (!files.media) throw new Error('新版 Anki 导出包缺少媒体清单。' + legacyExportHint);
    media = readModernMedia(expandAnkiFrame(files.media, 8 * MiB));
  } else if (files.media) {
    const entries = parseObject<string>(new TextDecoder().decode(files.media), 'Anki 媒体目录');
    for (const [key, name] of Object.entries(entries)) {
      if (!/^\d+$/.test(key) || typeof name !== 'string' || !name || media.has(name)) throw new Error('Anki 媒体目录异常。' + legacyExportHint);
      media.set(name, { key });
    }
  }
  const warnings: string[] = [];
  const collection = modern ? expandAnkiFrame(files[database], 128 * MiB) : files[database];
  const groups = await readGroups(collection, warnings, modern);
  return {
    groups, warnings, media: names => extractMedia(bytes, media, names),
    hasMedia: name => formats.has(name.split('.').pop()!.toLowerCase()) && !!sizes.get(media.get(name)?.key ?? ''),
  };
}
