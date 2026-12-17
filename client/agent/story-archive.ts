import { isGameSettingReaderCategory } from '../lib/game-settings-navigation';
import type { GameSettingEntry, GameSettingReaderCategoryCode, LocalGameSettingText } from '../types/genshin';
import type { StorySession } from './story-model';
import type { StoryPlan } from './story-plan';
import type { OpenStoryScope } from './story-search';
import { checkActive, type StorySource } from './story-turn';

export type ArchiveHost = {
  latest: () => Promise<string>;
  search: (query: string) => Promise<GameSettingEntry[]>;
  read: (id: string, category: GameSettingReaderCategoryCode) => Promise<LocalGameSettingText | null>;
  linked: (quest: number) => string[];
};

const normalize = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}']+/gu, ' ').trim();
const archiveIntent = /设定|图鉴|圣遗物|武器|装备|套装|命之座|天赋|技能|角色故事|角色资料|道具|食谱|料理|材料|秘境|名片|地理志|风之翼|原文|描述|书籍|图书|手记|成就|过场|字幕|摆设|七圣|artifact|weapon|item|equipment|recipe|description|lore|archive|cutscene|subtitles?|constellation|talent/iu;

function excerpt(text: string, terms: string[], limit: number) {
  const lower = text.toLowerCase();
  const match = terms.map(term => lower.indexOf(term)).find(i => i >= 0) ?? 0;
  const start = Math.max(0, match - Math.floor(limit / 4));
  return (start ? '…' : '') + text.slice(start, start + limit) + (text.length > start + limit ? '…' : '');
}

export async function collectArchive(session: StorySession, local: OpenStoryScope, plan: StoryPlan) {
  const { dependencies: { archive }, input: { scope, access, question, signal }, english, recordTool } = session;
  if (!archive || !access.archiveAccess || plan.recommendation) return [];
  const explicit = archiveIntent.test(question);
  const prior = plan.plan.usePrevious
    ? plan.history.slice(-1).flatMap(t => t.sources?.filter(s => s.archiveCategory).map(s => s.title) ?? []) : [];
  const quoted = Array.from(question.matchAll(/[《「“"]([^》」”"]{2,64})[》」”"]/gu), m => m[1]);
  const title = question.trim().replace(/(?:的)?(?:背景故事|故事|描述|设定|原文)[？?。]*$/u, '');
  const terms = [...new Set([...quoted, ...plan.literal.terms, ...(title !== question.trim() ? [title] : []), ...plan.plan.keywords, ...prior, ...plan.terms]
    .map(normalize).filter(t => t.length >= 2 && t.length <= 64))].slice(0, 3);
  const owners = scope.kind === 'attached' ? (local.current ? [local.current] : []) : plan.named;
  const linked = owners.flatMap(q => archive.linked(q.id).map(id => ({ id, version: q.version })));
  if (!explicit && !prior.length && !quoted.length && !plan.plot && title === question.trim()) return [];
  const trace = JSON.stringify({ terms, range: local.range });
  try {
    const candidates = new Map<string, { rank: number; version: string }>();
    if (explicit) for (const row of linked) candidates.set(row.id, { rank: 1, version: row.version });
    // Undated reference material belongs to the complete installed snapshot only.
    // A narrower story selection can only see records linked to a verified quest.
    if (scope.kind === 'version' && terms.length && access.accessThroughVersion.localeCompare(scope.through, undefined, { numeric: true }) >= 0
        && scope.through === await archive.latest()) {
      for (const term of terms) {
        checkActive(signal);
        const rows = await archive.search(term);
        for (const entry of rows) {
          if (!isGameSettingReaderCategory(entry.category)) continue;
          const exact = [entry.zh, entry.en].some(s => normalize(s) === term);
          if (!exact && !explicit) continue;
          if (!explicit && !prior.length && !normalize(question).includes(term)) continue;
          const rank = exact ? 0 : entry.searchMatch?.field === 'title' ? 2 : 3;
          if ((candidates.get(entry.id)?.rank ?? Infinity) > rank) {
            candidates.set(entry.id, { rank, version: scope.through });
          }
        }
        if ([...candidates.values()].some(x => x.rank === 0)) break;
      }
    }
    const records: Omit<StorySource, 'id'>[] = [];
    for (const [id, {version}] of [...candidates].sort((a,b) => a[1].rank - b[1].rank).slice(0, 3)) {
      checkActive(signal);
      const category = id.split(':')[0];
      if (!isGameSettingReaderCategory(category)) throw Error('游戏设定目录无效，请更新内容包。');
      const detail = await archive.read(id, category);
      checkActive(signal);
      if (!detail || detail.entry.id !== id || detail.entry.category !== category) throw Error('游戏设定目录与正文不一致，请更新内容包。');
      const text = (language: 'CHS' | 'EN') => detail.texts.find(x => x.language === language)?.content.trim();
      const zh = text('CHS'), en = text('EN');
      if (!zh && !en) throw Error('游戏设定正文缺失，请更新内容包。');
      records.push({ questId: null, itemId: id, archiveCategory: category, version,
        title: english ? detail.entry.en : detail.entry.zh, speaker: english ? 'Game archive' : '游戏设定',
        zh: zh ? excerpt(zh, terms, 900) : '', en: en ? excerpt(en, terms, 1500) : '', dialogId: null });
    }
    recordTool({ name: 'search_archive', status: 'ok', input: trace,
      output: JSON.stringify({ entries: records.map(({itemId,title}) => ({itemId,title})) }) });
    return records;
  } catch (error) {
    recordTool({ name: 'search_archive', status: 'error', input: trace, output: String(error) });
    throw error;
  }
}
