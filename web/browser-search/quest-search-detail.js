export function projectQuestSearchDetail(detail) {
  const bilingual = (value) => value ? {
    en: typeof value.en === 'string' ? value.en : '',
    zh: typeof value.zh === 'string' ? value.zh : '',
  } : null;
  return {
    id: detail.id,
    title: bilingual(detail.title),
    description: bilingual(detail.description),
    ...(detail.chapterNumber ? { chapterNumber: bilingual(detail.chapterNumber) } : {}),
    ...(detail.seriesTitle ? { seriesTitle: bilingual(detail.seriesTitle) } : {}),
    dialogue: detail.dialogue.map((line) => ({
      id: line.id,
      role: bilingual(line.role),
      fallbackRole: typeof line.fallbackRole === 'string' ? line.fallbackRole : '',
      text: bilingual(line.text),
    })),
    // Search responses only need dialogue text and metadata; full task content
    // stays in the public static asset used by the Web reader.
    steps: [],
  };
}
