import { readDeepSeekApiKey } from './browser-ai-credential.web';
import { MAX_DIALOGUE_AI_QUESTION } from './story-agent';

export { MAX_DIALOGUE_AI_QUESTION };

const DEEPSEEK_CHAT = { endpoint: 'https://api.deepseek.com/v1/chat/completions', model: 'deepseek-flash' };

export type DialogueAiSettings = { endpoint: string; model: string; key: string };
export class DeepSeekCredentialError extends Error {}

export async function readDialogueAiSettings(): Promise<DialogueAiSettings | null> {
  const key = await readDeepSeekApiKey();
  return key ? { ...DEEPSEEK_CHAT, key } : null;
}

export async function requestDialogueAi(settings: DialogueAiSettings, body: object, signal: AbortSignal) {
  if (settings.endpoint !== DEEPSEEK_CHAT.endpoint || settings.model !== DEEPSEEK_CHAT.model || !settings.key) {
    throw new Error('DeepSeek 配置无效，请到「我的 → 账户管理 → AI 服务」重新保存。');
  }
  let response: Response;
  try {
    response = await fetch(settings.endpoint, {
      method: 'POST',
      credentials: 'omit',
      redirect: 'error',
      signal,
      headers: { Authorization: `Bearer ${settings.key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...body, model: settings.model, stream: false }),
    });
  } catch {
    if (signal.aborted) throw new Error('已停止本轮请求。');
    throw new Error('无法连接 DeepSeek，请检查网络；若控制台提示 CORS，当前网页来源暂不受 DeepSeek 允许。');
  }
  if (response.status === 401 || response.status === 403) throw new DeepSeekCredentialError('DeepSeek 拒绝访问，请检查 API Key 和模型权限。');
  if (response.status === 429) throw new Error('模型服务请求受限，请检查额度或稍后重试。');
  if (!response.ok) throw new Error(`DeepSeek 返回 HTTP ${response.status}，请检查额度或服务状态。`);
  const payload = await response.json().catch(() => { throw new Error('DeepSeek 返回的内容不是有效 JSON。'); });
  const message = payload?.choices?.[0]?.message;
  if (!message || typeof message !== 'object') throw new Error('DeepSeek 没有返回有效的对话消息。');
  return message as { content?: unknown; tool_calls?: unknown; reasoning_content?: unknown };
}
