import localExamples from '../../shared/local-study-examples.json';
import { publicClientConfig } from './public-client-config';

export function getLocalStudyExample(word: string) {
  const key = word.trim().toLowerCase() as keyof typeof localExamples;
  return publicClientConfig.localMode && Object.hasOwn(localExamples, key) ? localExamples[key] : null;
}

export function getLocalStudyAudioUri(word: string, example?: string) {
  const localExample = getLocalStudyExample(word);
  if (!localExample || (example !== undefined && example !== localExample.en)) return null;
  const kind = example === undefined ? 'word' : 'example';
  return `/local-study-audio/v1/${word.trim().toLowerCase()}-${kind}.mp3`;
}
