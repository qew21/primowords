# Fixed reading comprehension questions

Each file represents one quest and is named with its quest ID. Questions appear after the reader finishes the quest. The source of truth is the English task detail; each question and expected answer is provided in English and Chinese.

## Record structure

Each quest JSON uses schemaVersion 2 and contains questId, title, version, languages, dialogueCount, and a questions array. `dialogueCount` preserves the source package's dialogue-row count; the 10-line cutoff counts rows with non-empty English text. Every included task has six questions in this order: three at difficulty level 4, then three at level 6 or higher. Each question has a stable ID, a concise one-sentence prompt, bilingual question and expected-answer strings (`en` and `zh`), and evidenceDialogIds pointing to supporting English source dialogue.

Expected answers are semantic grading references, not exact-match strings. Chinese text translates the English question and answer; it must preserve their meaning and evidence scope. Level 4 questions focus on key facts, sequence, and direct relationships. Level 6+ questions may require synthesis or inference, but must remain grounded in the English quest text.

Quests with 10 or fewer English dialogue lines are excluded from the question bank and recorded in the coverage manifest with the skip reason.

## Source and scope

Questions are reviewed one quest at a time from the local English task details. This is authored local content; no backend lookup is used.

The public bank is limited to the 446 quests in `data/local-content-1.4.0.zip` (through version 1.4.0). The [manifest](manifest.json) lists 385 question sets (2,310 questions) and 61 short quests. Only the files listed there belong in `en/`. Keep later releases, batch manifests and supplemental questions outside this repository.
