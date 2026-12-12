import { formatQuestDisplayText } from '../lib/quest-text-format';
import type { QuestDetail } from '../types/genshin';
import type { StorySearchPage } from './story-agent';
import { findQuestSearchMatchIndex, matchesQuestSearchText } from '../lib/quest-search';

export const MAX_STORY_TERMS = 8;

export function storyKeywords(values: string[]) {
  return [...new Set(values.map(value => value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}']+/gu, ' ').trim()).filter(value =>
    value.length <= 48 && (value.length >= 2 || /^\p{Script=Han}$/u.test(value)) && /[\p{L}\p{N}]/u.test(value),
  ))].slice(0, MAX_STORY_TERMS);
}

function quotedPhrases(text: string) {
  // A title can contain another kind of quotation mark. Only its own closing
  // delimiter ends the phrase, so inner punctuation stays part of the title.
  const phrases = /《[^《》\n]+》|「[^「」\n]+」|『[^『』\n]+』|“[^“”\n]+”|"[^"\n]+"/gu;
  return Array.from(text.matchAll(phrases), match => match[0].slice(1, -1).trim());
}

export function literalStoryKeywords(question: string) {
  const literals = quotedPhrases(question);
  const after = question.match(/^\s*(?:请问|我想知道|想知道|原神里|原神中)?\s*([\p{Script=Han}·A-Za-z ]{2,22}?)(?:后来|最后|现在)(?:怎么|怎样|有没有|发生|结局|去了|怎么样|死|还|活)/u);
  const englishAfter = question.match(/\bwhat (?:ever )?happened to ([\p{L}][\p{L}\p{N}' -]{1,40})[?!.]?$/iu);
  const identity = question.match(/^\s*(?:请问|原神里|原神中)?\s*([\p{Script=Han}·A-Za-z ]{2,22}?)(?:是谁|是什么(?:角色|人物|怪物)?)[？?。\s]*$/u);
  return {
    terms: storyKeywords([...literals, after?.[1] ?? '', englishAfter?.[1] ?? '', identity?.[1] ?? '']),
    recent: !!(after || englishAfter),
  };
}

export function explicitlyNamedQuest(question: string, title: QuestDetail['title']) {
  const normalize = (text: string) => text.normalize('NFKC').toLowerCase().replace(/[’‘]/gu, "'").replace(/[‐‑–—]/gu, '-').trim();
  const withoutBoundaryPunctuation = (text: string) => text.replace(/^[,.:;!?，。；：！？]+|[,.:;!?，。；：！？]+$/gu, '').trim();
  const text = normalize(question);
  const quoted = quotedPhrases(text);
  return Object.values(title).some(value => {
    if (!value) return false;
    const name = normalize(value);
    if (quoted.some(phrase => phrase === name || withoutBoundaryPunctuation(phrase) === withoutBoundaryPunctuation(name))) return true;
    if (/^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(name)) {
      return text.includes(name) && /(?:任务|篇章|剧情|一幕|一章|中[，,]|里[，,])/u.test(text);
    }
    return /\b(?:quest|chapter|act)\b/u.test(text) && text.includes(name);
  });
}

export type StoryTaskField = { field: string; index?: number; en?: string; zh?: string; ja?: string };

export function storyTaskFields(quest: QuestDetail): StoryTaskField[] {
  return [
    { field: 'description', ...quest.description }, { field: 'title', ...quest.title },
    { field: 'seriesTitle', ...quest.seriesTitle }, { field: 'chapterNumber', ...quest.chapterNumber },
    { field: 'parentTitle', ...quest.parentTitle }, { field: 'sceneSummary', en: quest.sceneSummary },
    ...(quest.roleSummary ?? []).map((text, index) => ({ field: 'roleSummary', index, en: text })),
    ...quest.steps.map((step, index) => ({ field: 'step', index, ...step.text })),
  ];
}

// Older saved excerpts include the speaker prefix before the game's leading #.
// Format them for display without rewriting the stored conversation.
export function storyCitationText(text: string, language: 'en' | 'zh') {
  if (!text.includes('#')) return text;
  const separator = language === 'zh' ? '：' : ': ';
  return text.split('\n').map(line => {
    const speaker = line.indexOf(separator + '#');
    const start = speaker < 0 ? 0 : speaker + separator.length;
    return line.slice(0, start) + formatQuestDisplayText(line.slice(start), language);
  }).join('\n');
}

/** Keep bounded windows around hits rather than dropping evidence after character 500. */
export function storyEvidenceText(value: string | undefined, keywords: string[], language: 'en' | 'zh' | 'ja') {
  // Resolve player-dependent text before clipping so a window cannot split a token.
  const text = formatQuestDisplayText((value ?? '').replace(/<[^>]*>/gu, '').trim(), language);
  if (text.length <= 500) return text;
  const windows = keywords.filter(term => matchesQuestSearchText(text, term)).map(term => {
    const index = findQuestSearchMatchIndex(text, term);
    let start = Math.max(0, index - 120);
    // The shared index helper can return zero when punctuation was collapsed.
    // Verify the excerpt with the same matcher used by retrieval.
    if (!matchesQuestSearchText(text.slice(start, start + 500), term)) {
      let found = false;
      for (let offset = 0; offset < text.length; offset += 250) {
        if (matchesQuestSearchText(text.slice(offset, offset + 500), term)) {
          start = offset;
          found = true;
          break;
        }
      }
      if (!found) throw new Error(`无法截取本地命中证据（${term}），请检查原文字段格式。`);
    }
    return { start, end: Math.min(text.length, start + 500) };
  }).sort((a, b) => a.start - b.start);
  if (!windows.length) return text.slice(0, 500);
  const merged: typeof windows = [];
  for (const window of windows) {
    const last = merged.at(-1);
    if (last && window.start <= last.end) last.end = Math.max(last.end, window.end);
    else merged.push({ ...window });
  }
  return merged.map(({ start, end }) => `${start ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`).join('\n');
}

type Match = { quest: QuestDetail; line: number | null; field: 'dialogue' | 'speaker' | 'task'; keywords: string[]; rank: number; taskField?: StoryTaskField };

export type StoryCandidatePage = { keyword: string; group?: string; page: StorySearchPage; offset: number };
export type RankedStoryCandidate = {
  questId: number; version: string; matchedKeywords: string[]; titleMatches: number; score: number;
};

export type StoryCandidateSelection = {
  candidates: RankedStoryCandidate[];
  reservedLanes: Array<{ keyword: string; totalHits: number; selected: number }>;
};

/**
 * Merge paged local-index hits before loading task payloads. Query order is
 * deliberately ignored: rare terms, independent query coverage, and title
 * matches are more useful than a model's arbitrary keyword ordering.
 */
export function rankStoryCandidates(pages: StoryCandidatePage[], versions: string[], recent: boolean): RankedStoryCandidate[] {
  const versionOrder = new Map(versions.map((version, index) => [version, index]));
  const totals = new Map<string, number>();
  for (const { keyword, page } of pages) totals.set(keyword, Math.max(totals.get(keyword) ?? 0, page.totalHits));
  const candidates = new Map<number, { version: string; terms: Set<string>; titleMatches: number; score: number }>();
  for (const { keyword, page } of pages) {
    const total = totals.get(keyword) ?? page.totalHits;
    const specificity = total > 0 ? 1 / Math.log2(total + 2) : 0;
    for (const hit of page.hits) {
      let candidate = candidates.get(hit.questId);
      if (!candidate) {
        candidate = { version: hit.version, terms: new Set(), titleMatches: 0, score: 0 };
        candidates.set(hit.questId, candidate);
      } else if (candidate.version !== hit.version) {
        throw new Error(`本地索引为任务 #${hit.questId} 返回了冲突版本。`);
      }
      if (candidate.terms.has(keyword)) continue;
      candidate.terms.add(keyword);
      candidate.score += 1 + specificity * 2 + (hit.titleMatch ? 0.75 : 0);
      if (hit.titleMatch) candidate.titleMatches += 1;
    }
  }
  return [...candidates.entries()].map(([questId, candidate]) => ({
    questId,
    version: candidate.version,
    matchedKeywords: [...candidate.terms],
    titleMatches: candidate.titleMatches,
    score: candidate.score + Math.max(0, candidate.terms.size - 1) * 1.25,
  })).sort((left, right) => {
    const versionGap = (versionOrder.get(left.version) ?? versions.length) - (versionOrder.get(right.version) ?? versions.length);
    const relevanceGap = right.score - left.score
      || right.matchedKeywords.length - left.matchedKeywords.length
      || right.titleMatches - left.titleMatches;
    return recent ? versionGap || relevanceGap || left.questId - right.questId
      : relevanceGap || versionGap || left.questId - right.questId;
  });
}

/**
 * Keep a small head from the most selective query lanes before filling the
 * detail-read budget by overall relevance. Broad, overlapping terms otherwise
 * let the same popular tasks occupy every detail slot and hide useful results
 * that rank slightly lower in a more discriminative query.
 */
export function selectStoryCandidates(
  pages: StoryCandidatePage[], ranked: RankedStoryCandidate[], limit: number,
): StoryCandidateSelection {
  if (!Number.isSafeInteger(limit) || limit < 0) throw new Error('剧情候选详情预算无效。');
  if (!limit || !ranked.length) return { candidates: [], reservedLanes: [] };

  const lanes = new Map<string, { keyword: string; totalHits: number; ranks: Map<number, number> }>();
  for (const { keyword, group, page, offset } of pages) {
    const key = group ?? keyword;
    const lane = lanes.get(key) ?? { keyword, totalHits: page.totalHits, ranks: new Map<number, number>() };
    lane.totalHits = Math.min(lane.totalHits, page.totalHits);
    page.hits.forEach((hit, index) => {
      const rank = offset + index;
      lane.ranks.set(hit.questId, Math.min(lane.ranks.get(hit.questId) ?? Number.POSITIVE_INFINITY, rank));
    });
    lanes.set(key, lane);
  }

  const activeLanes = [...lanes.values()].filter(lane => lane.totalHits > 0 && lane.ranks.size)
    .sort((left, right) => left.totalHits - right.totalHits || left.keyword.localeCompare(right.keyword));
  const reservedLaneCount = Math.min(4, activeLanes.length, limit);
  const laneHeadLimit = reservedLaneCount ? Math.max(1, Math.floor(limit / reservedLaneCount)) : 0;
  const selectedIds = new Set<number>();
  const reservedLanes = activeLanes.slice(0, reservedLaneCount).map(lane => {
    const laneIds = [...lane.ranks.entries()].sort((left, right) => left[1] - right[1])
      .slice(0, laneHeadLimit).map(([questId]) => questId);
    laneIds.forEach(questId => selectedIds.add(questId));
    return { keyword: lane.keyword, totalHits: lane.totalHits, selected: laneIds.length };
  });

  for (const candidate of ranked) {
    if (selectedIds.size >= limit) break;
    selectedIds.add(candidate.questId);
  }
  return {
    candidates: ranked.filter(candidate => selectedIds.has(candidate.questId)).slice(0, limit),
    reservedLanes,
  };
}

export function rankStoryPassages(rows: Array<{ quest: QuestDetail; keywords: string[] }>, keywords: string[], versions: string[], recent: boolean): Match[] {
  const versionOrder = new Map(versions.map((version, index) => [version, index]));
  const matches = (fields: (string | undefined)[], terms: string[]) =>
    terms.filter(term => fields.some(field => field && matchesQuestSearchText(field, term)));
  const candidates = rows.map(({ quest, keywords: terms }) => {
    const entries: Match[] = [];
    const allTerms = storyKeywords([...keywords, ...terms]);
    for (const taskField of storyTaskFields(quest)) {
      const taskTerms = matches([taskField.en, taskField.zh, taskField.ja], allTerms);
      if (taskTerms.length) entries.push({ quest, line: null, field: 'task', taskField,
        keywords: taskTerms, rank: 26 + Math.min(8, taskTerms.length * 2) });
    }
    quest.dialogue.forEach((line, index) => {
      const text = matches([line.text.en, line.text.zh, line.text.ja], allTerms);
      const speaker = matches([line.role.en, line.role.zh, line.role.ja, line.fallbackRole], allTerms);
      const matched = storyKeywords([...text, ...speaker]);
      if (!matched.length) return;
      entries.push({
        quest, line: index, field: text.length ? 'dialogue' : 'speaker', keywords: matched,
        rank: (text.length ? 32 : 19) + Math.min(8, matched.length * 2),
      });
    });
    // Prefer windows with several explicit mentions, then give other tasks a turn
    // before taking a second passage from the same task.
    const direct = new Set(entries.flatMap(entry => entry.field === 'dialogue' && entry.line !== null ? [entry.line] : []));
    for (const entry of entries) {
      if (entry.line === null) continue;
      for (let offset = -2; offset <= 2; offset += 1) {
        if (offset && direct.has(entry.line + offset)
          && quest.dialogue[entry.line + offset].talkId === quest.dialogue[entry.line].talkId) entry.rank += 1;
      }
    }
    entries.sort((a, b) => b.rank - a.rank || (recent ? (b.line ?? -1) - (a.line ?? -1) : 0));
    const first = entries[0];
    if (!first) return [];
    const second = entries.find(candidate => candidate !== first && (candidate.line === null || first.line === null
      || Math.abs(candidate.line - first.line) > 4));
    return second ? [first, second] : [first];
  }).filter(group => group.length);
  candidates.sort(([a], [b]) => {
    const versionGap = (versionOrder.get(a.quest.version) ?? versions.length) - (versionOrder.get(b.quest.version) ?? versions.length);
    return b.rank - a.rank || versionGap;
  });
  const [top, ...others] = candidates;
  if (!top) return [];
  return recent
    ? [...top, ...others.map(group => group[0]), ...others.flatMap(group => group.slice(1))].slice(0, 6)
    : [...candidates.map(group => group[0]), ...candidates.flatMap(group => group.slice(1))].slice(0, 6);
}
