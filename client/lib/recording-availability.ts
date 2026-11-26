import type { SelectedExample } from '../types/anki';

// Harmony overrides this module to require a recording before offering playback.
export const deviceSpeechEnabled: boolean = true;

export function hasWordRecording(word: string, filename?: string): boolean {
  void word;
  void filename;
  return true;
}

export function useExampleRecording(word: string, text: string, example: Pick<SelectedExample, 'audioTarget' | 'questTarget'> | null | undefined): boolean {
  void word;
  void text;
  void example;
  return true;
}
