import type { GameVoiceLanguage } from './voice-preferences';
import { useCallback, useEffect, useState } from 'react';
import { readReaderAsset } from './reader-locale-asset';
import { gunzipSync, strFromU8 } from 'fflate';
import type { CharacterVoice, QuestDetail } from '../types/genshin';

type LineText = [text: string, label: string];
type ReaderLocales = {
  schemaVersion: 1;
  quests: Record<string, [title: string, description: string, steps: Record<string, string>]>;
  dialogues: Record<string, Record<string, LineText>>;
  voices: Record<'character' | 'battle', Record<string, [name: string, lines: Record<string, LineText>]>>;
};

let loading: Promise<ReaderLocales> | undefined;
const indexes = new Map<GameVoiceLanguage, ReadonlySet<number>>();

async function readJsonAsset(moduleId: number): Promise<unknown> {
  return JSON.parse(strFromU8(gunzipSync(await readReaderAsset(moduleId)))) as unknown;
}

function readReaderLocales() {
  loading ??= readJsonAsset(require('../assets/genshin-reader-locales-v1.json.gz')).then((value) => {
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

let audioIndexLoading: Promise<Record<GameVoiceLanguage, number[]>> | undefined;

export async function bundledLocalizedAudioIds(language: GameVoiceLanguage) {
  const existing = indexes.get(language);
  if (existing) return existing;
  audioIndexLoading ??= readJsonAsset(require('../assets/genshin-localized-audio-ids-v1.json.gz')).then((data) => {
    const values = data as Record<GameVoiceLanguage, number[]>;
    for (const locale of ['en-US', 'ja-JP', 'zh-CN', 'ko-KR'] as const) {
      const ids = values?.[locale];
      if (!ids?.length || !ids.every((id, index) => Number.isSafeInteger(id) && id > (ids[index - 1] ?? 0))) {
        throw new Error(`${locale} 任务语音索引无效，请更新应用。`);
      }
    }
    return values;
  }).catch((error: unknown) => {
    audioIndexLoading = undefined;
    throw error;
  });
  const result = new Set((await audioIndexLoading)[language]);
  indexes.set(language, result);
  return result;
}

export function useKoreanReaderLocales(enabled: boolean) {
  const [data, setData] = useState<ReaderLocales | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    void readReaderLocales().then((value) => {
      if (active) setData(value);
    }).catch(() => {
      if (active) setError('韩文文本加载失败，请重试。');
    });
    return () => { active = false; };
  }, [enabled, attempt]);
  const retry = useCallback(() => {
    setError(null);
    setAttempt((value) => value + 1);
  }, []);
  return { data: enabled ? data : null, error: enabled ? error : null, retry };
}

export function addKoreanQuestText(detail: QuestDetail, data: ReaderLocales): QuestDetail {
  const header = data.quests[detail.id];
  const lines = data.dialogues[detail.id];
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

export function addKoreanVoiceText(voice: CharacterVoice, kind: 'character' | 'battle', data: ReaderLocales): CharacterVoice {
  const character = data.voices[kind][voice.id];
  return {
    ...voice,
    name: { ...voice.name, ko: character?.[0] },
    lines: voice.lines.map((line) => {
      const text = character?.[1][line.id];
      return { ...line, ko: text?.[0], sectionKo: text?.[1] };
    }),
  };
}
