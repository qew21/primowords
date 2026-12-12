import type { ReadingDraft } from './reading-material';

// Pasting remains available on platforms without a file picker.
export const pickReadingFile: ((onSelect: (name: string, draft: Promise<ReadingDraft>) => void) => void) | null = null;
