import localExamples from '../../shared/local-study-examples.json';
import { publicClientConfig } from './public-client-config';

export function getLocalStudyAudioUri(word: string) {
  const key = word.trim().toLowerCase();
  if (!publicClientConfig.localMode || !Object.hasOwn(localExamples, key)) return null;
  return `/local-study-audio/v1/${key}-word.mp3`;
}
