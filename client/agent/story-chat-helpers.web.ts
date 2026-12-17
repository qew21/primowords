import { LegacyDatabaseBusyError } from './story-database';
import { StoryHistoryConflictError, StoryPreferenceConflictError } from './browser-story-history.web';
import { StoryLinkError } from './reading-conversations';
import type { StoryTurn } from './story-agent';

export function reportStoryUiError(error: unknown, message: string) {
  console.warn('[story-companion]', error);
  if (error instanceof StoryLinkError || error instanceof StoryHistoryConflictError || error instanceof StoryPreferenceConflictError) return error.message;
  if (error instanceof LegacyDatabaseBusyError) return '旧版页面还在使用本机记录，请刷新或关闭其他预览页后重试。';
  return message;
}

export function replaceTurn(turns: StoryTurn[], next: StoryTurn) {
  const index = turns.findIndex(turn => turn.id === next.id);
  if (index < 0) return [...turns, next];
  return turns.map((turn, current) => current === index ? next : turn);
}

const toolNames: Record<string, string> = {
  reading_tutor: '英语表达辅导', plan_search: '分析关键词', search_archive: '搜索游戏设定', search_dialogue: '搜索本地剧情', read_dialogue_context: '展开原文',
  validate_citations: '校验出处引用', compose: '整理本轮回答',
  model_format_retry: '修正模型输出格式', model_cache: '本机模型缓存',
  saved_memory: '本轮使用的跨会话记忆', read_named_tasks: '读取点名任务和相邻剧情',
  research: '判断是否需要补查', request_model: '请求模型', turn_failure: '本轮异常',
};
const englishToolNames: Record<string, string> = {
  reading_tutor: 'Review English', plan_search: 'Plan local search', search_archive: 'Search game archive', search_dialogue: 'Search local quests', read_dialogue_context: 'Read source passage',
  validate_citations: 'Verify citations', compose: 'Prepare answer',
  model_format_retry: 'Retry response validation', model_cache: 'Reuse local response',
  saved_memory: 'Load saved preferences', read_named_tasks: 'Read named and neighboring quests',
  research: 'Check for missing evidence', request_model: 'Request model', turn_failure: 'Turn error',
};
export function storyToolName(name: string, english: boolean) {
  return (english ? englishToolNames : toolNames)[name] ?? name;
}
