export function projectQuestSearchDetail(detail) {
  const bilingual = (value) => value ? {
    en: typeof value.en === 'string' ? value.en : '',
    zh: typeof value.zh === 'string' ? value.zh : '',
  } : null;
  return {
    id: detail.id,
    title: bilingual(detail.title),
    description: bilingual(detail.description),
    ...(detail.parentTitle ? { parentTitle: bilingual(detail.parentTitle) } : {}),
    ...(detail.chapterNumber ? { chapterNumber: bilingual(detail.chapterNumber) } : {}),
    ...(detail.seriesTitle ? { seriesTitle: bilingual(detail.seriesTitle) } : {}),
    sceneSummary: detail.sceneSummary,
    steps: detail.steps.map((step) => ({ id: step.id, text: bilingual(step.text) })),
    dialogue: detail.dialogue.map((line) => ({
      id: line.id,
      role: bilingual(line.role),
      fallbackRole: typeof line.fallbackRole === 'string' ? line.fallbackRole : '',
      text: bilingual(line.text),
    })),
  };
}
