import { Parser } from 'htmlparser2';
import { calculateFsrsSchedule } from '../../shared/fsrs-scheduling';
import type { ReadingAnchor } from '../../shared/reading-library';

export type ReadingCardInput = {
  word: string;
  definition: string;
  example: string;
  translation?: string;
  source: string;
  anchor: ReadingAnchor;
};

export type PersonalMapping = { front: number; back: number; example: number; translation: number };
export type PersonalRow = { id: string; fields: string[]; cloze?: number; tags?: string };
export type PersonalGroup = {
  name: string;
  columns: string[];
  mapping: PersonalMapping;
  rows: PersonalRow[];
};
export type PersonalImport = {
  groups: PersonalGroup[];
  warnings: string[];
  media?: (names: Set<string>) => Promise<Map<string, Blob>>;
  hasMedia?: (name: string) => boolean;
};
export type PersonalCard = {
  id: string;
  front: string;
  back: string;
  example: string;
  translation: string;
  tags?: string;
  files: string[];
  anchor?: ReadingAnchor;
  schedule?: ReturnType<typeof calculateFsrsSchedule>;
};
export type PersonalRating = Parameters<typeof calculateFsrsSchedule>[0];
export const MAX_CARDS = 50000;

const columnMatchers = {
  word: /^(word|headword|term|词头|单词|英语单词|英文单词|词条|词汇)$/iu,
  front: /^(front|question|text|正面|问题|原文|英文|英语|文本)$/iu,
  back: /^(definition|meaning|answer|back|translation|back extra|extra|中文释义|背面|释义|词义|答案|翻译|译文|中文|注释)$/iu,
  example: /^(example(_?en)?|sentence|context|例句|英语例句|英文例句|原句)$/iu,
  translation: /^(example_?zh|example translation|sentence translation|中文例句|例句翻译|例句译文)$/iu,
};
export function detectMapping(columns: string[]): PersonalMapping {
  const index = (matcher: RegExp) => columns.findIndex(name => matcher.test(name.trim()));
  const word = index(columnMatchers.word);
  const front = Math.max(0, word >= 0 ? word : index(columnMatchers.front));
  const back = index(columnMatchers.back);
  return {
    front,
    back: back >= 0 ? back : columns.length > 1 ? (front === 0 ? 1 : 0) : -1,
    example: index(columnMatchers.example),
    translation: index(columnMatchers.translation),
  };
}

function delimitedRows(text: string, separator: string) {
  const rows: string[][] = [];
  let row: string[] = [], field = '';
  let quoted = false, closed = false;
  for (let i = 0; i <= text.length; i++) {
    const char = i === text.length ? '\n' : text[i];
    if (quoted) {
      if (char !== '"') field += char;
      else if (text[i + 1] === '"') { field += '"'; i++; }
      else { quoted = false; closed = true; }
    } else if (char === separator || char === '\n') {
      row.push(field.trim());
      field = '';
      closed = false;
      if (row.length > 100) throw new Error('词表列数超过 100，请检查分隔符。');
      if (char === '\n') {
        if (row.length > 1 || row[0]) rows.push(row);
        if (rows.length > MAX_CARDS + 1) throw new Error('单次最多导入 5 万张卡，请拆分词表。');
        row = [];
      }
    } else if (closed && char !== ' ') throw new Error('第 ' + (rows.length + 1) + ' 行引号后有多余字符，请检查分隔符。');
    else if (char === '"' && !field) quoted = true;
    else field += char;
  }
  if (quoted) throw new Error('词表存在未闭合的双引号，请检查最后一条记录。');
  return rows;
}

export function parseDelimitedDeck(text: string, filename: string, header?: boolean): PersonalImport & { header?: boolean } {
  const lines = text.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n').split('\n');
  const metadata = new Map<string, string>();
  while (/^#[\w ]+:/u.test(lines[0])) {
    const line = lines.shift()!;
    const colon = line.indexOf(':');
    metadata.set(line.slice(1, colon).toLowerCase(), line.slice(colon + 1).trim());
  }
  const separators: Record<string, string> = { tab: '\t', comma: ',', semicolon: ';', pipe: '|' };
  const declared = metadata.get('separator')?.toLowerCase();
  const separator = declared
    ? Object.hasOwn(separators, declared) && separators[declared]
    : /\.tsv$/i.test(filename) || lines[0]?.includes('\t') ? '\t' : ',';
  if (!separator) throw new Error('不支持该分隔符，请导出为制表符或逗号分隔的词表。');
  const records = delimitedRows(lines.join('\n'), separator);
  if (!records.length) throw new Error('词表没有数据行。');
  const named = metadata.get('columns');
  const useHeader = header ?? (records[0].some(name => columnMatchers.word.test(name) || columnMatchers.front.test(name))
    && records[0].some(name => columnMatchers.back.test(name)));
  const columns = named ? delimitedRows(named, separator)[0]
    : useHeader ? records.shift()! : records[0].map((_, i) => '第 ' + (i + 1) + ' 列');
  if (!columns?.length || !records.length) throw new Error('词表没有卡片，请检查列名和数据行。');
  if (records.length > MAX_CARDS) throw new Error('单次最多导入 5 万张卡，请拆分词表。');
  const rows = records.map((fields, i) => {
    if (fields.length !== columns.length) throw new Error('第 ' + (i + 1) + ' 条记录列数不一致，请检查引号和分隔符。');
    return { id: String(i + 1), fields };
  });
  return {
    header: named ? undefined : useHeader,
    groups: [{ name: '词表', columns, rows, mapping: detectMapping(columns) }],
    warnings: [],
  };
}

// Parse text without creating DOM nodes. No template, URL, script or style in a deck is executed.
function plainField(value: string, files: Set<string>) {
  const source = value.replace(/\[sound:([^\]]+)\]/gi, (_, name) => { files.add(name); return ''; });
  if (!/[<&]/.test(source)) return source.trim();
  let text = '', ignored = 0;
  const skip = /^(script|style|iframe|object|svg|template)$/i;
  new Parser({
    onopentag(name, attrs) {
      if (skip.test(name)) ignored++;
      if (ignored) return;
      if (name === 'img' && attrs.src) files.add(attrs.src);
      if (name === 'br') text += '\n';
    },
    onclosetag(name) {
      if (skip.test(name)) ignored--;
      if (!ignored && /^(div|p|li|tr|h[1-6])$/i.test(name)) text += '\n';
    },
    ontext(piece) { if (!ignored) text += piece; },
  }).end(source);
  return text.replace(/\u00a0/g, ' ').replace(/\n\s*\n/g, '\n').trim();
}

export function mapPersonalCard(row: PersonalRow, mapping: PersonalMapping): PersonalCard {
  const files = new Set<string>();
  const field = (index: number) => {
    if (index === -1) return '';
    if (typeof row.fields[index] !== 'string') throw new Error('该记录缺少第 ' + (index + 1) + ' 列，请调整字段映射。');
    return plainField(row.fields[index], files);
  };
  let front = field(mapping.front), back = field(mapping.back);
  const example = field(mapping.example), translation = field(mapping.translation);
  // Some Anki note types put media in a separate, unmapped audio field.
  for (const raw of row.fields) {
    if (/\[sound:|<img\b/i.test(raw)) plainField(raw, files);
  }
  const mask = /\{\{c(\d+)::([^{}]*?)\}\}/gi;
  const cloze = row.cloze ?? (front.match(/\{\{c(\d+)::/i)?.[1]);
  if (cloze) {
    const answers: string[] = [];
    front = front.replace(mask, (_, ordinal, payload: string) => {
      const [answer, hint] = payload.split('::');
      if (Number(ordinal) !== Number(cloze)) return answer;
      answers.push(answer);
      return '[' + (hint || '…') + ']';
    });
    if (!answers.length || /\{\{c\d+::/i.test(front)) throw new Error('未能定位填空，请检查正面字段。暂不支持嵌套填空。');
    back = [answers.join(' · '), back].filter(Boolean).join('\n');
  } else if (mapping.front === mapping.back) throw new Error('正面和背面请选择不同字段。');
  if (!front || !back) throw new Error('卡片正面或背面缺少文本，请检查字段映射。');
  return { id: row.id, front, back, example, translation, tags: row.tags, files: [...files] };
}

export function nextPersonalReview(card: PersonalCard, rating: PersonalRating, now: number) {
  if (card.schedule && (!card.schedule.fsrsState || !Number.isFinite(card.schedule.nextReviewMs))) {
    throw new Error('这张卡的本机排程损坏，已停止评分。');
  }
  return calculateFsrsSchedule(rating, card.schedule, now);
}

export async function preparePersonalCards(draft: PersonalImport, withMedia: boolean, confirmPartial?: (message: string) => boolean) {
  const cards: PersonalCard[] = [];
  const names = new Set<string>();
  const invalid: string[] = [];
  const missing = new Set<string>();
  for (const group of draft.groups) {
    for (const [index, row] of group.rows.entries()) {
      try {
        const card = mapPersonalCard(row, group.mapping);
        if (!withMedia) card.files = [];
        else if (draft.hasMedia) {
          card.files = card.files.filter(name => {
            if (draft.hasMedia!(name)) return true;
            missing.add(name);
            return false;
          });
        }
        for (const name of card.files) names.add(name);
        cards.push(card);
      } catch (error) {
        invalid.push(group.name + ' 第 ' + (index + 1) + ' 张卡片，' + (error as Error).message);
      }
      if ((cards.length + invalid.length) % 300 === 0) await new Promise(resolve => setTimeout(resolve, 0));
    }
  }
  if (!cards.length) throw new Error(invalid[0] ?? '没有可导入的卡片。');
  if (invalid.length || missing.size) {
    const summary = [
      invalid.length && (invalid.length + ' 张卡无法导入。' + invalid[0]),
      missing.size && (missing.size + ' 个媒体文件缺失或格式不支持，包括 ' + [...missing].slice(0, 2).join('、').slice(0, 100) + '。'),
    ].filter(Boolean).join('\n');
    if (!confirmPartial?.(summary + '\n跳过上述缺项，仅保存 ' + cards.length + ' 张有效卡片及 ' + names.size + ' 个媒体文件？')) {
      throw new Error(summary + ' 尚未保存，请检查原始文件和字段映射。');
    }
  }
  if (names.size && !draft.media) throw new Error('文本词表没有媒体文件，请取消导入媒体。');
  const files = names.size ? await draft.media!(names) : new Map<string, Blob>();
  return { cards, files };
}
