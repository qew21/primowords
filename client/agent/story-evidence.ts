import { getQuestDialogId } from '../lib/quest-reader';
import type { QuestDetail } from '../types/genshin';
import { rankStoryPassages, storyEvidenceText, storyTaskFields, type StoryTaskField } from './story-retrieval';
import type { StorySource } from './story-turn';

export class StaleStoryCitationError extends Error {}

const MAX_EXCERPT_LINES = 12;
const NAMED_QUEST_FULL_DIALOGUE_LIMIT = 80;

function readTaskField(quest: QuestDetail, source: StorySource) {
  if (!source.taskField) return undefined; // Explicit compatibility for saved pre-field task citations.
  const identity = source.taskField;
  const field = storyTaskFields(quest).find(candidate => candidate.field === identity.field && candidate.index === identity.index);
  if (!field || (field.field === 'step' && String(quest.steps[field.index!]?.id) !== source.itemId)
    || ![field.en, field.zh, field.ja].some(text => text?.trim())) {
    throw new StaleStoryCitationError('引用的本地任务字段已更新或缺失，请重新提问。');
  }
  return field;
}

function distinctDialogueWindows(quest: QuestDetail) {
  const windows: number[][] = [];
  quest.dialogue.forEach((line, index) => {
    const last = windows.at(-1);
    if (last && last.length < MAX_EXCERPT_LINES && quest.dialogue[last[0]].talkId === line.talkId) last.push(index);
    else windows.push([index]);
  });
  // The bundle may repeat a multi-line exchange for equivalent quest branches.
  // Preserve the original order and source of the first copy without spending the budget on every repeat.
  const seenExchanges = new Set<string>();
  return windows.filter(window => {
    if (window.length < 2) return true;
    const exchange = JSON.stringify(window.map(index => {
      const { text, role, fallbackRole } = quest.dialogue[index];
      return [text.zh, text.en, text.ja, role.zh, role.en, fallbackRole];
    }));
    const repeated = seenExchanges.has(exchange);
    seenExchanges.add(exchange);
    return !repeated;
  });
}

export type StoryEvidence = ReturnType<typeof createStoryEvidence>;

// IDs must stay stable across the initial search, follow-ups and subsequent tool calls in this turn.
export function createStoryEvidence(sources: Map<string, StorySource>, allowed: string[], english: boolean, historicalExpansionRequired: boolean) {
  const sourceKeys = new Map<string, StorySource>();

  function register(quest: QuestDetail, line?: QuestDetail['dialogue'][number], taskField?: StoryTaskField, keywords: string[] = [],
    excerpt?: { zh: string; en: string; endItemId: string }) {
    const itemId = line ? String(line.id) : taskField?.field === 'step' ? String(quest.steps[taskField.index!].id) : '';
    const key = quest.id + ':' + (taskField ? `task:${taskField.field}:${taskField.index ?? ''}` : itemId + (excerpt ? ':' + excerpt.endItemId : ''));
    const en = excerpt?.en ?? (taskField && !taskField.en && !english
      ? storyEvidenceText(taskField.ja, keywords, 'ja')
      : storyEvidenceText(taskField ? taskField.en : line ? line.text.en : quest.description.en || quest.title.en, keywords, 'en'));
    const zh = excerpt?.zh ?? storyEvidenceText(taskField ? taskField.zh : line ? line.text.zh : quest.description.zh || quest.title.zh, keywords, 'zh');
    const existing = sourceKeys.get(key);
    if (existing) {
      // A later search may match another part of the same long field.
      if (!excerpt && (taskField || line)) {
        existing.en = [...new Set([existing.en, en])].filter(Boolean).join('\n');
        existing.zh = [...new Set([existing.zh, zh])].filter(Boolean).join('\n');
      }
      return existing;
    }
    const source: StorySource = {
      id: 'd' + (sources.size + 1), questId: quest.id, itemId, version: quest.version, title: english ? quest.title.en || quest.title.zh : quest.title.zh || quest.title.en,
      section: line ? 'dialogue' : 'task', speaker: line && !excerpt ? (english ? line.role.en || line.fallbackRole : line.role.zh || line.role.en || line.fallbackRole) : '',
      en, zh,
      dialogId: line ? getQuestDialogId(line) : null,
      ...(excerpt ? { endItemId: excerpt.endItemId } : {}),
      ...(taskField ? { taskField: { field: taskField.field, index: taskField.index } } : {}),
    };
    sources.set(source.id, source);
    sourceKeys.set(key, source);
    return source;
  }

  function registerExcerpt(quest: QuestDetail, lines: QuestDetail['dialogue'], terms: string[]) {
    return register(quest, lines[0], undefined, terms, {
      endItemId: String(lines.at(-1)!.id),
      zh: lines.map(line => [line.role.zh || line.role.en || line.fallbackRole, storyEvidenceText(line.text.zh, terms, 'zh')].filter(Boolean).join('：')).join('\n'),
      en: lines.map(line => [line.role.en || line.fallbackRole, storyEvidenceText(line.text.en, terms, 'en')].filter(Boolean).join(': ')).join('\n'),
    });
  }

  function seriesTitle(quest: QuestDetail) {
    return english ? quest.seriesTitle?.en || quest.seriesTitle?.zh : quest.seriesTitle?.zh || quest.seriesTitle?.en;
  }

  function passage(quest: QuestDetail, index: number | null, radius = 2, taskField?: StoryTaskField, keywords: string[] = [],
    expandSteps = false, following = radius, indexes?: number[]) {
    const series = seriesTitle(quest);
    if (index === null) {
      const task = register(quest, undefined, taskField, keywords);
      const start = taskField?.field === 'step' ? Math.max(0, taskField.index! - radius) : 0;
      const steps = expandSteps ? quest.steps.slice(start, start + 6).map((step, offset) =>
        register(quest, undefined, { field: 'step', index: start + offset, ...step.text }, keywords)) : undefined;
      return { series, matched: task.id, task, steps };
    }
    const selected = quest.dialogue[index];
    if (!selected) throw new Error('本机任务已更新，找不到所选对白，请重新选择。');
    const lines = (indexes ? indexes.map(i => quest.dialogue[i]) : quest.dialogue.slice(Math.max(0, index - radius), index + following + 1))
      .filter(line => line.talkId === selected.talkId);
    if (historicalExpansionRequired) {
      const excerpt = registerExcerpt(quest, lines, keywords);
      return { series, matched: excerpt.id, lines: [excerpt] };
    }
    return {
      series, matched: register(quest, selected, undefined, keywords).id,
      lines: lines.map(line => register(quest, line, undefined, keywords)),
    };
  }

  // Rebuild evidence from the current scoped quest, never from saved text. For
  // an excerpt the cited fact may be at its end, far beyond the first line.
  function referencedPassage(quest: QuestDetail, source: StorySource, keywords: string[], expand = false) {
    const radius = expand ? 5 : 2;
    if (source.section === 'task') return passage(quest, null, radius, readTaskField(quest, source), keywords, expand);
    const first = quest.dialogue.findIndex(line => String(line.id) === source.itemId);
    if (first < 0) throw new StaleStoryCitationError('引用的本地对白已更新，请重新提问。');
    if (source.endItemId === undefined) return passage(quest, first, radius, undefined, keywords);

    const window = quest.dialogue.slice(first, first + MAX_EXCERPT_LINES);
    const last = window.findIndex(line => String(line.id) === source.endItemId);
    const sameTalk = (line: QuestDetail['dialogue'][number]) => line.talkId === window[0].talkId;
    if (last < 0 || !window.slice(0, last + 1).every(sameTalk)) throw new StaleStoryCitationError('引用的本地对白片段已更新，请重新提问。');
    const excerpt = registerExcerpt(quest, window.slice(0, last + 1).filter(sameTalk), keywords);
    const lines = [excerpt];
    if (expand) {
      const nearby = (start: number, end: number) => quest.dialogue.slice(Math.max(0, start), end)
        .filter(sameTalk).map(line => register(quest, line, undefined, keywords));
      lines.unshift(...nearby(first - radius, first));
      lines.push(...nearby(first + last + 1, first + last + 1 + radius));
    }
    return { series: seriesTitle(quest), matched: excerpt.id, lines };
  }

  function namedTaskEvidence(quest: QuestDetail, relation: 'named' | 'before' | 'after', terms: string[], crossQuest: boolean) {
    const description = register(quest, undefined, storyTaskFields(quest)[0], terms);
    const ranked = rankStoryPassages([{ quest, keywords: terms }], terms, allowed, false);
    const relevant = ranked.flatMap(match => match.line === null ? [] : [match.line]);
    const distinct = distinctDialogueWindows(quest);
    const distinctLineCount = distinct.reduce((count, window) => count + window.length, 0);
    const fullDialogue = relation === 'named' ? distinctLineCount <= NAMED_QUEST_FULL_DIALOGUE_LIMIT
      : crossQuest && distinctLineCount <= 36;
    const selected = fullDialogue ? distinct
      : distinct.filter(window => relevant.some(index => window.some(line => Math.abs(index - line) <= 2)))
        .slice(0, relation === 'named' ? 8 : 2);
    const passages = selected.map(window => registerExcerpt(quest, window.map(index => quest.dialogue[index]), terms));
    return { relation, description, passages };
  }

  return { sources, passage, referencedPassage, namedTaskEvidence };
}
