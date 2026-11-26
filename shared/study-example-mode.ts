export type StudyExampleMode = 'server' | 'local';

export function shouldUseServerStudyExampleIndex(mode?: StudyExampleMode) {
  return mode !== 'local';
}
