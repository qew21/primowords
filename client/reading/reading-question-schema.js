// Shared by the local bundle validator and the single-quest reader.
function isBilingual(pair) {
  return typeof pair?.en === 'string' && pair.en.trim() && typeof pair.zh === 'string' && pair.zh.trim();
}

function validateReadingQuestions(record, quest) {
  const englishIds = new Set(quest.dialogue.filter(line => line.text.en.trim()).map(line => line.id));
  if (record?.schemaVersion !== 2 || record.questId !== quest.id || record.version !== quest.version
    || record.title !== quest.title.en || record.dialogueCount !== quest.dialogue.length
    || !Array.isArray(record.questions) || record.questions.length !== 6) {
    throw new Error(`Reading questions do not match quest ${quest.id}.`);
  }
  for (const [index, item] of record.questions.entries()) {
    if (item?.id !== `q${index + 1}` || !Number.isSafeInteger(item.difficultyLevel)
      || (index < 3 ? item.difficultyLevel !== 4 : item.difficultyLevel < 6)
      || !isBilingual(item.question) || !isBilingual(item.expectedAnswer)
      || !Array.isArray(item.evidenceDialogIds) || !item.evidenceDialogIds.length
      || new Set(item.evidenceDialogIds).size !== item.evidenceDialogIds.length
      || item.evidenceDialogIds.some(id => !englishIds.has(id))) {
      throw new Error(`Invalid question or English evidence in quest ${quest.id}, question ${index + 1}.`);
    }
  }
  return record.questions;
}

exports.validateReadingQuestions = validateReadingQuestions;
