import archive from './archive-categories.json';
export type GameTextSentenceSource = {
  kind: 'gameText';
  category: keyof typeof archive | 'skills' | 'equipment' | 'books' | 'documents' | 'sceneTexts';
  entryId: string;
  paragraphIndex: number;
  paragraphHash: string;
  start: number;
  end: number;
  textHash: string;
};

export type SavedSentenceSource =
  | GameTextSentenceSource
  | {
      kind: 'quest';
      questId: number;
      version: string;
      section: 'dialogue' | 'steps';
      itemId: string;
    }
  | {
      kind: 'characterVoice';
      characterId: string;
      lineId: string;
    }
  | {
      kind: 'battleVoice';
      characterId: string;
      lineId: string;
    };

export type SavedSentenceRef = {
  source: SavedSentenceSource;
  createdAt: string;
};

export type SavedSentenceListResponse = {
  total: number;
  pagination: { page: number; pageSize: number; totalPages: number };
  sentences: SavedSentenceRef[];
};

export function normalizeSavedSentenceSource(value: unknown): SavedSentenceSource | null {
  if (!value || typeof value !== 'object') return null;
  const source = value as Record<string, unknown>;
  if (source.kind === 'gameText'
    && typeof source.category === 'string' && (['books', 'documents', 'sceneTexts', 'skills', 'equipment'].includes(source.category) || Object.prototype.hasOwnProperty.call(archive,source.category))
    && typeof source.entryId === 'string' && source.entryId.startsWith(`${source.category}:`) && source.entryId.length > source.category.length + 1 && source.entryId.length <= 200
    && Number.isSafeInteger(source.paragraphIndex) && Number(source.paragraphIndex) >= 0
    && Number(source.paragraphIndex) <= 1_000_000
    && typeof source.paragraphHash === 'string' && /^[a-f0-9]{16}$/.test(source.paragraphHash)
    && Number.isSafeInteger(source.start) && Number(source.start) >= 0
    && Number.isSafeInteger(source.end) && Number(source.end) > Number(source.start) && Number(source.end) <= 1_000_000
    && typeof source.textHash === 'string' && /^[a-f0-9]{16}$/.test(source.textHash)) {
    return { kind: 'gameText', category: source.category, entryId: source.entryId, paragraphIndex: source.paragraphIndex,
      paragraphHash: source.paragraphHash, start: source.start, end: source.end, textHash: source.textHash } as GameTextSentenceSource;
  }
  if (source.kind === 'quest'
    && Number.isSafeInteger(source.questId) && Number(source.questId) > 0
    && typeof source.version === 'string' && source.version.length > 0 && source.version.length <= 100
    && (source.section === 'dialogue' || source.section === 'steps')
    && typeof source.itemId === 'string' && source.itemId.length > 0 && source.itemId.length <= 200) {
    return {
      kind: 'quest',
      questId: Number(source.questId),
      version: source.version,
      section: source.section,
      itemId: source.itemId,
    };
  }
  if ((source.kind === 'characterVoice' || source.kind === 'battleVoice')
    && typeof source.characterId === 'string' && source.characterId.length > 0 && source.characterId.length <= 200
    && typeof source.lineId === 'string' && source.lineId.length > 0 && source.lineId.length <= 200) {
    return { kind: source.kind, characterId: source.characterId, lineId: source.lineId };
  }
  return null;
}

export function savedSentenceSourceKey(source: SavedSentenceSource): string {
  if (source.kind === 'quest') return JSON.stringify(['quest', source.questId, source.version, source.section, source.itemId]);
  if (source.kind === 'gameText') return JSON.stringify(['gameText', source.category, source.entryId, source.paragraphIndex, source.paragraphHash, source.start, source.end, source.textHash]);
  return JSON.stringify([source.kind, source.characterId, source.lineId]);
}

export function parseSavedSentenceSource(kind: string, sourceKey: string): SavedSentenceSource | null {
  let value: unknown;
  try { value = JSON.parse(sourceKey); } catch { return null; }
  if (!Array.isArray(value) || value[0] !== kind) return null;
  if (kind === 'gameText') return normalizeSavedSentenceSource({ kind, category: value[1], entryId: value[2], paragraphIndex: value[3], paragraphHash: value[4], start: value[5], end: value[6], textHash: value[7] });
  return kind === 'quest'
    ? normalizeSavedSentenceSource({ kind, questId: value[1], version: value[2], section: value[3], itemId: value[4] })
    : kind === 'characterVoice' || kind === 'battleVoice'
      ? normalizeSavedSentenceSource({ kind, characterId: value[1], lineId: value[2] })
      : null;
}
