import type { SelectedExample } from '../types/anki';
import { publicClientConfig } from './public-client-config';

// Local mode has no remote recording service, so let the browser speak
// words that are not present in its small bundled recording set.
export const deviceSpeechEnabled = publicClientConfig.localMode;

export function hasWordRecording(word: string, filename?: string): boolean {
  void word;
  void filename;
  return true;
}

export function useExampleRecording(
  word: string,
  text: string,
  example: Pick<SelectedExample, 'audioTarget' | 'questTarget'> | null | undefined,
): boolean {
  void word;
  void text;
  void example;
  return true;
}
