import { parseSavedSentenceSource, savedSentenceSourceKey, type SavedSentenceSource } from '../../shared/saved-sentences';
import siteConfig from '../../shared/public-site-config.json';
import { DEFAULT_SENTENCE_PRESENTATION, type SentencePresentation } from './sentence-presentation';

export const SHARED_SENTENCE_PATH = '/shared-sentence' as const;

export function sharedSentenceParams(source: SavedSentenceSource, presentation: SentencePresentation = DEFAULT_SENTENCE_PRESENTATION) {
  return {
    kind: source.kind,
    source: savedSentenceSourceKey(source),
    ...(presentation !== DEFAULT_SENTENCE_PRESENTATION && { lang: presentation }),
  };
}

export function readSharedSentenceParams(kind: unknown, source: unknown): SavedSentenceSource | null {
  if (typeof kind !== 'string' || typeof source !== 'string' || source.length > 1600) return null;
  return parseSavedSentenceSource(kind, source);
}

export function sharedSentenceUrl(source: SavedSentenceSource, presentation?: SentencePresentation) {
  const params = new URLSearchParams(sharedSentenceParams(source, presentation));
  return new URL(`${SHARED_SENTENCE_PATH}?${params}`, siteConfig.webOrigin).href;
}

export function sharedSentenceReaderHref(source: SavedSentenceSource) {
  if (source.kind === 'gameText') {
    return `/game-text?${new URLSearchParams({ sourceKey: savedSentenceSourceKey(source) })}`;
  }
  if (source.kind === 'quest') {
    return `/quests?${new URLSearchParams({
      questId: String(source.questId), questVersion: source.version, section: source.section, itemId: source.itemId,
      ...(source.section === 'steps' ? { showStep: '1' } : {}),
    })}`;
  }
  return `/quests?${new URLSearchParams({
    characterId: source.characterId, voiceLineId: source.lineId,
    voiceKind: source.kind === 'battleVoice' ? 'battle' : 'character',
  })}`;
}
