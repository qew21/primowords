export type BundledWordAudioState = {
  operation: 'startup' | 'first-install' | 'data-update';
  status: 'checking' | 'reading' | 'installing' | 'finishing' | 'ready' | 'error';
  message: string;
  completedFiles?: number;
  totalFiles?: number;
  error?: string;
};
