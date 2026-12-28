import type { GameVoiceLanguage } from './voice-preferences';
import { useCallback, useEffect, useState } from 'react';
import { recordAppLog } from './app-logger';
import { useAppPreferences } from './app-preferences';
import { readReaderAsset, readKoreanReaderScope } from './reader-locale-asset';
import { gunzipSync, strFromU8 } from 'fflate';
import type { CharacterVoice, QuestDetail } from '../types/genshin';
import { formatQuestDisplayText } from './quest-text-format';

type LineText = [text: string, label: string];
type ReaderLocales = {
  schemaVersion: 1;
  quests: Record<string, [title: string, description: string, steps: Record<string, string>]>;
  dialogues: Record<string, Record<string, LineText>>;
  voices: Record<'character' | 'battle', Record<string, [name: string, lines: Record<string, LineText>]>>;
};
export type KoreanReaderKind = 'quest' | 'character' | 'battle';
export type KoreanReaderScope = [ReaderLocales['quests'][string] | null, Record<string, LineText>]
  | ReaderLocales['voices']['character'][string];

let loading: Promise<ReaderLocales> | undefined;
const indexes = new Map<GameVoiceLanguage, ReadonlySet<number>>();

export type ReaderAssetName = 'genshin-reader-locales-v1.json.gz' | 'genshin-localized-audio-ids-v1.json.gz';

async function readJsonAsset(name: ReaderAssetName): Promise<unknown> {
  return JSON.parse(strFromU8(gunzipSync(await readReaderAsset(name)))) as unknown;
}

function readReaderLocales() {
  loading ??= readJsonAsset('genshin-reader-locales-v1.json.gz').then((value) => {
    const data = value as ReaderLocales;
    if (data?.schemaVersion !== 1 || !data.quests || !data.dialogues || !data.voices?.character || !data.voices.battle) {
      throw new Error('阅读语言资源不完整，请更新应用。');
    }
    return data;
  }).catch((error: unknown) => {
    loading = undefined;
    throw error;
  });
  return loading;
}

async function readKoreanScopeFromArchive(kind: KoreanReaderKind, id: string): Promise<KoreanReaderScope | null> {
  const data = await readReaderLocales();
  if (kind !== 'quest') return data.voices[kind][id] ?? null;
  const header = data.quests[id];
  const lines = data.dialogues[id];
  return header || lines ? [header ?? null, lines ?? {}] : null;
}

const koreanScopes = new Map<string, Promise<KoreanReaderScope | null>>();

export function loadKoreanReaderScope(kind: KoreanReaderKind, id: string) {
  if (!readKoreanReaderScope) return readKoreanScopeFromArchive(kind, id);
  const key = `${kind}:${id}`;
  const cached = koreanScopes.get(key);
  if (cached) {
    koreanScopes.delete(key);
    koreanScopes.set(key, cached);
    return cached;
  }
  const request = readKoreanReaderScope(kind, id).catch((error: unknown) => {
    if (koreanScopes.get(key) === request) koreanScopes.delete(key);
    throw error;
  });
  koreanScopes.set(key, request);
  if (koreanScopes.size > 12) koreanScopes.delete(koreanScopes.keys().next().value!);
  return request;
}

export function prefetchKoreanQuest(questId: number) {
  if (readKoreanReaderScope) {
    // The reader owns failure feedback and retry. A speculative failure must
    // only evict the cached request, including if the user closes the quest.
    void loadKoreanReaderScope('quest', String(questId)).catch(() => undefined);
  }
}

type VoiceKind = 'character' | 'battle';
type AudioIndexes = {
  schemaVersion: 1;
  quests: Record<GameVoiceLanguage, number[]>;
  voices: Record<VoiceKind, Record<GameVoiceLanguage, string[]>>;
};
let audioIndexLoading: Promise<AudioIndexes> | undefined;
const voiceIndexes = new Map<string, ReadonlySet<string>>();

function readAudioIndexes() {
  audioIndexLoading ??= readJsonAsset('genshin-localized-audio-ids-v1.json.gz').then((data) => {
    const values = data as AudioIndexes;
    if (values?.schemaVersion !== 1) throw new Error('语音索引版本无效，请更新应用。');
    for (const locale of ['en-US', 'ja-JP', 'zh-CN', 'ko-KR'] as const) {
      const ids = values.quests?.[locale];
      if (!ids?.length || !ids.every((id, index) => Number.isSafeInteger(id) && id > (ids[index - 1] ?? 0))
        || !values.voices?.character?.[locale]?.length || !values.voices.battle?.[locale]?.length) {
        throw new Error(`${locale} 语音索引无效，请更新应用。`);
      }
    }
    return values;
  }).catch((error: unknown) => {
    audioIndexLoading = undefined;
    throw error;
  });
  return audioIndexLoading;
}

export async function bundledLocalizedAudioIds(language: GameVoiceLanguage) {
  const existing = indexes.get(language);
  if (existing) return existing;
  const result = new Set((await readAudioIndexes()).quests[language]);
  indexes.set(language, result);
  return result;
}

export async function bundledVoiceAudioIds(kind: VoiceKind, language: GameVoiceLanguage) {
  const key = `${kind}:${language}`;
  const cached = voiceIndexes.get(key);
  if (cached) return cached;
  const result = new Set((await readAudioIndexes()).voices[kind][language]);
  voiceIndexes.set(key, result);
  return result;
}

export function useBundledVoiceAudioIds(kind: VoiceKind, language: GameVoiceLanguage, enabled: boolean) {
  const english = useAppPreferences().locale === 'en';
  const key = `${kind}:${language}`;
  const [loaded, setLoaded] = useState<{ key: string; ids?: ReadonlySet<string>; failed?: boolean }>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    void bundledVoiceAudioIds(kind, language).then((ids) => {
      if (active) setLoaded({ key, ids });
    }).catch((caught) => {
      if (!active) return;
      recordAppLog('warn', ['[reader] load voice availability', key, caught]);
      setLoaded({ key, failed: true });
    });
    return () => { active = false; };
  }, [attempt, enabled, key, kind, language]);
  const retry = useCallback(() => {
    setLoaded(undefined);
    setAttempt((value) => value + 1);
  }, []);
  const current = enabled && loaded?.key === key ? loaded : undefined;
  const error = current?.failed ? (english ? 'Voice audio unavailable.' : '配音暂不可用。') : undefined;
  return { key: current?.key, ids: current?.ids, error, retry };
}

export function useKoreanReaderLocales(kind: KoreanReaderKind, id: string | undefined, enabled: boolean) {
  const english = useAppPreferences().locale === 'en';
  const key = enabled && id ? `${kind}:${id}` : null;
  const [loaded, setLoaded] = useState<{ key: string; data?: KoreanReaderScope | null; failed?: boolean }>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!key || !id) return;
    let active = true;
    void loadKoreanReaderScope(kind, id).then((data) => {
      if (active) setLoaded({ key, data });
    }).catch((error: unknown) => {
      if (!active) return;
      recordAppLog('warn', ['[reader] load Korean text', key, error]);
      setLoaded({ key, failed: true });
    });
    return () => { active = false; };
  }, [attempt, id, key, kind]);
  const retry = useCallback(() => {
    setLoaded(undefined);
    setAttempt((value) => value + 1);
  }, []);
  const current = loaded?.key === key ? loaded : undefined;
  const error = current?.failed ? (english ? 'Retry loading Korean text' : '重新加载韩文文本') : undefined;
  return { data: current?.data, error, pending: Boolean(key && !current), retry };
}

export function addKoreanQuestText(detail: QuestDetail, [header, lines]: KoreanReaderScope): QuestDetail {
  if (typeof header === 'string') throw new Error('韩文任务文本格式无效。');
  return {
    ...detail,
    title: { ...detail.title, ko: header?.[0] },
    description: { ...detail.description, ko: header?.[1] },
    steps: detail.steps.map((step) => ({ ...step, text: { ...step.text, ko: header?.[2][step.id] } })),
    dialogue: detail.dialogue.map((line) => {
      const text = lines?.[line.id];
      return { ...line, text: { ...line.text, ko: text?.[0] }, role: { ...line.role, ko: text?.[1] } };
    }),
  };
}

export function addKoreanVoiceText(voice: CharacterVoice, [name, lines]: KoreanReaderScope): CharacterVoice {
  if (typeof name !== 'string') throw new Error('韩文角色文本格式无效。');
  return {
    ...voice,
    name: { ...voice.name, ko: name },
    lines: voice.lines.map((line) => {
      const text = lines[line.id];
      return { ...line, ko: text && formatQuestDisplayText(text[0], 'ko'), sectionKo: text?.[1] };
    }),
  };
}
