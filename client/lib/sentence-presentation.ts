import type { QuestLocalizedText } from '../types/genshin';
import type { ReaderLanguageMode } from './reader-language';
import type { GameVoiceLanguage, VoiceLanguagePreference } from './voice-preferences';

const languages = {
  en: { voice: 'en-US', label: '英文' },
  zh: { voice: 'zh-CN', label: '中文' },
  ja: { voice: 'ja-JP', label: '日文' },
  ko: { voice: 'ko-KR', label: '韩文' },
} as const;

export type SentenceLanguage = keyof typeof languages;
export type SentencePresentation = SentenceLanguage | 'en-zh' | 'ja-zh' | 'ko-zh';
export const DEFAULT_SENTENCE_PRESENTATION: SentencePresentation = 'en-zh';

export function readSentencePresentation(value: unknown): SentencePresentation | null {
  switch (value) {
    case undefined: return DEFAULT_SENTENCE_PRESENTATION;
    case 'en': case 'zh': case 'ja': case 'ko': case 'en-zh': case 'ja-zh': case 'ko-zh': return value;
    default: return null;
  }
}

function primaryLanguage(presentation: SentencePresentation): SentenceLanguage {
  switch (presentation) {
    case 'en-zh': return 'en';
    case 'ja-zh': return 'ja';
    case 'ko-zh': return 'ko';
    default: return presentation;
  }
}

export function readerSentencePresentation(mode: ReaderLanguageMode, voice: VoiceLanguagePreference): SentencePresentation {
  if (mode !== 'none' && mode !== 'both') return mode;
  const language = voice === 'ja-JP' ? 'ja' : voice === 'ko-KR' ? 'ko' : 'en';
  return mode === 'both' ? `${language}-zh` : language;
}

export function sentenceVoiceLanguage(presentation: SentencePresentation): GameVoiceLanguage {
  return languages[primaryLanguage(presentation)].voice;
}

// Pair the chosen foreign text with its translation in the lookup panel.
// Audio still belongs to the reader's current voice. If either text is absent,
// preserve the exact original mode, including its missing-text diagnostic.
export function selectionPresentation(text: QuestLocalizedText, voice: VoiceLanguagePreference, mode = DEFAULT_SENTENCE_PRESENTATION) {
  const paired = readerSentencePresentation('both', voice);
  return text.zh.trim() && text[primaryLanguage(paired)]?.trim() ? paired : mode;
}

export function presentSentence(text: QuestLocalizedText, presentation: SentencePresentation = DEFAULT_SENTENCE_PRESENTATION) {
  const requested = primaryLanguage(presentation);
  const original = text[requested]?.trim() ?? '';
  const chinese = text.zh.trim();
  const language = presentation === DEFAULT_SENTENCE_PRESENTATION && !original && chinese ? 'zh' : requested;
  const primary = language === 'zh' ? chinese : original;
  const translation = presentation.endsWith('-zh') && language !== 'zh' && chinese !== primary ? chinese : '';
  return { primary, translation, language, label: languages[language].label };
}
