// FTS4 external-content COUNT(*) scans the source quest text and can report
// all quests even when the actual index is empty. Our generated/default FTS4
// schema includes one docsize record per indexed document (no matchinfo=fts3).
// https://www.sqlite.org/fts3.html#shadow_tables
export const QUEST_SEARCH_DOCUMENT_COUNT_SQL = 'SELECT COUNT(*) AS count FROM quests_search_docsize';
