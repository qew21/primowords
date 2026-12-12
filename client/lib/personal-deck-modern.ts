import { Decompress, decompress } from 'fzstd';
import type { SQLiteDatabase } from 'expo-sqlite';

export type AnkiModel = {
  name: string;
  type: number;
  flds: { name: string }[];
  tmpls: { name: string; qfmt: string }[];
};
export type MediaEntry = { key: string; size?: number; sha1?: Uint8Array };
const decoder = new TextDecoder('utf-8', { fatal: true });
const damaged = '新版 Anki 牌组数据损坏，请重新导出。';

// The selected fields follow proto/anki/import_export.proto and notetypes.proto
// in https://github.com/ankitects/anki. Unknown fields are skipped by wire type.
function* fields(bytes: Uint8Array): Generator<[number, Uint8Array | number]> {
  if (!(bytes instanceof Uint8Array)) throw new Error(damaged);
  let pos = 0;
  const integer = () => {
    let n = 0;
    for (let i = 0; i < 10 && pos < bytes.length; i++) {
      const b = bytes[pos++];
      n += (b & 127) * 2 ** (7 * i);
      if (b < 128) return n;
    }
    throw new Error(damaged);
  };
  while (pos < bytes.length) {
    const tag = integer(), wire = tag & 7;
    if (tag < 8 || tag > 0xffffffff) throw new Error(damaged);
    if (wire === 0) yield [tag, integer()];
    else {
      const length = wire === 2 ? integer() : wire === 1 ? 8 : wire === 5 ? 4 : -1;
      if (length < 0 || length > bytes.length - pos) throw new Error(damaged);
      if (wire === 2) yield [tag, bytes.subarray(pos, pos + length)];
      pos += length;
    }
  }
}

export function packageVersion(bytes: Uint8Array) {
  for (const [tag, value] of fields(bytes)) if (tag === 8 && typeof value === 'number') return value;
  throw new Error(damaged);
}

// Anki emits a single Zstd frame per ZIP member. Inspect the window and block
// boundaries before allocating decoder memory (RFC 8878 sections 3.1.1.1–2).
export function expandAnkiFrame(data: Uint8Array, limit: number, expected?: number) {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const flag = data[4];
  if (data.length < 9 || view.getUint32(0, true) !== 0xfd2fb528 || (flag & 0x0b)) throw new Error(damaged);
  const single = !!(flag & 32);
  let pos = single ? 5 : 6;
  const width = (flag >> 6) ? 1 << (flag >> 6) : Number(single);
  let size = width === 2 ? 256 : 0;
  for (let i = 0; i < width; i++) size += data[pos++] * 2 ** (8 * i);
  const window = single ? size : 2 ** (10 + (data[5] >> 3)) * (1 + (data[5] & 7) / 8);
  if (window > limit || size > limit || (expected !== undefined && expected > limit)) throw new Error('Anki 解压空间超限，请拆分牌组。');
  let last = false;
  while (!last && pos + 3 <= data.length) {
    const header = data[pos] + (data[pos + 1] << 8) + (data[pos + 2] << 16);
    last = !!(header & 1);
    const type = (header >> 1) & 3;
    if (type === 3) throw new Error(damaged);
    pos += 3 + (type === 1 ? 1 : header >> 3);
  }
  if (!last || pos + (flag & 4 ? 4 : 0) !== data.length) throw new Error(damaged);
  try {
    // Media lengths are declared in the manifest and verified against SHA-1.
    if (expected !== undefined) return decompress(data, new Uint8Array(expected));
    const chunks: Uint8Array[] = [];
    let total = 0;
    new Decompress(chunk => {
      total += chunk.length;
      if (total > limit) throw new Error(damaged);
      if (chunk.length) chunks.push(chunk);
    }).push(data, true);
    if (width && size !== total) throw new Error(damaged);
    const output = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      output.set(chunk, offset);
      offset += chunk.length;
    }
    return output;
  } catch {
    throw new Error('Anki 解压失败，请检查文件并尝试按兼容模式重新导出。');
  }
}

export function readModernMedia(bytes: Uint8Array) {
  const index = new Map<string, MediaEntry>();
  for (const [tag, entry] of fields(bytes)) {
    if (tag !== 10 || typeof entry === 'number') continue;
    let name = '', size = 0, sha1: Uint8Array | undefined;
    for (const [key, val] of fields(entry)) {
      if (key === 10 && typeof val !== 'number') name = decoder.decode(val);
      if (key === 16 && typeof val === 'number') size = val;
      if (key === 26 && typeof val !== 'number') sha1 = val;
    }
    if (!name || !size || sha1?.length !== 20 || index.has(name) || index.size >= 60000) throw new Error(damaged);
    index.set(name, { key: String(index.size), size, sha1 });
  }
  return index;
}

export async function verifyModernMedia(bytes: Uint8Array, entry: MediaEntry) {
  if (!entry.size || !entry.sha1) throw new Error(damaged);
  const result = expandAnkiFrame(bytes, 16 * 1024 * 1024, entry.size);
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-1', new Uint8Array(result)));
  if (result.length !== entry.size || !entry.sha1.every((n, i) => n === hash[i])) throw new Error('Anki 媒体校验失败，请重新导出原牌组。');
  return result;
}

// Expo Web's multi-row worker holds column_blob() views into SQLite's WASM heap.
// A later sqlite3_step() can overwrite an earlier row before the worker posts
// the batch. Return stable text for the small protobuf configs in both queries.
function configBytes(hex: string) {
  if (typeof hex !== 'string' || hex.length % 2 || /[^a-f0-9]/i.test(hex)) {
    throw new Error('Anki 笔记或卡面配置读取失败，请检查导出包。');
  }
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.slice(2 * i, 2 * i + 2), 16);
  return bytes;
}

export async function readModernModels(db: SQLiteDatabase) {
  const col = await db.getFirstAsync<{ ver: number }>('SELECT ver FROM col LIMIT 1');
  if (col?.ver !== 18) throw new Error('不支持此 Anki 数据库版本，请按兼容模式重新导出。');
  const models: Record<string, AnkiModel> = Object.create(null);
  type ModelRow = { id: string; name: string; configHex: string };
  const notes = await db.getAllAsync<ModelRow>('SELECT CAST(id AS TEXT) AS id, name, hex(config) AS configHex FROM notetypes');
  for (const row of notes) {
    let type = 0; // Protobuf omits KIND_NORMAL=0.
    for (const [tag, val] of fields(configBytes(row.configHex))) if (tag === 8 && typeof val === 'number') type = val;
    if (type !== 0 && type !== 1) throw new Error('暂不支持此 Anki 笔记类型。');
    models[row.id] = { name: row.name, type, flds: [], tmpls: [] };
  }
  const columns = await db.getAllAsync<Omit<ModelRow, 'config'> & { ord: number }>(
    'SELECT CAST(f.ntid AS TEXT) AS id, f.ord, f.name FROM fields f JOIN notetypes n ON n.id=f.ntid ORDER BY f.ntid, f.ord',
  );
  for (const field of columns) {
    const model = models[field.id];
    if (field.ord !== model?.flds.length) throw new Error(damaged);
    model.flds.push({ name: field.name });
  }
  const templates = await db.getAllAsync<ModelRow & { ord: number }>(
    'SELECT CAST(t.ntid AS TEXT) AS id, t.ord, t.name, hex(t.config) AS configHex FROM templates t JOIN notetypes n ON n.id=t.ntid ORDER BY t.ntid, t.ord',
  );
  for (const template of templates) {
    const model = models[template.id];
    let question = '';
    for (const [tag, val] of fields(configBytes(template.configHex))) if (tag === 10 && typeof val !== 'number') question = decoder.decode(val);
    if (template.ord !== model?.tmpls.length || !question) throw new Error(damaged);
    model.tmpls.push({ name: template.name, qfmt: question });
  }
  return models;
}
