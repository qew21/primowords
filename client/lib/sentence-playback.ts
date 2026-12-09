import type { GameVoiceLanguage } from './voice-preferences';

export type SentencePlayback = { uri: string; dialogue?: never }
  | { uri?: never; dialogue: { id: number; language: GameVoiceLanguage } };

export type SentencePlaybackButtonProps = SentencePlayback & {
  locale: 'zh' | 'en';
  onErrorChange: (error: string | null) => void;
};
