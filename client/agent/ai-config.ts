import { DEEPSEEK_BASE_URL, DEEPSEEK_MODEL } from './model-services';
export const DEFAULT_AI_BASE_URL = DEEPSEEK_BASE_URL;
export const DEFAULT_AI_MODEL = DEEPSEEK_MODEL;
export const BROWSER_AI_CHANGE_EVENT = 'primowords-ai-settings-changed';

export type BrowserAiConfig = { baseUrl: string; model: string; enabled: boolean; key: string };
export type BrowserAiPreview = Omit<BrowserAiConfig, 'key'> & { maskedKey: string; revision: string };

export class BrowserAiConfigError extends Error {}

export function normalizeAiBaseUrl(input: string) {
  const address = input.trim();
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    throw new BrowserAiConfigError('请填写完整的服务地址，例如 https://api.deepseek.com/v1。');
  }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) {
    throw new BrowserAiConfigError('请使用 HTTPS 地址。本机服务可使用 http://localhost 或 http://127.0.0.1。');
  }
  if (!/^https?:\/\//iu.test(address) || /[\s\\?#]/u.test(address) || url.username || url.password) {
    throw new BrowserAiConfigError('请检查服务地址，去掉空格、登录信息、查询参数和片段。');
  }
  const path = url.pathname.replace(/\/+$/u, '').replace(/\/chat\/completions$/u, '');
  return url.origin + path;
}

export function validateAiConfig(input: BrowserAiConfig): BrowserAiConfig {
  const baseUrl = normalizeAiBaseUrl(input.baseUrl);
  const model = input.model.trim();
  const key = input.key.trim();
  if (!model || /\s/u.test(model)) throw new BrowserAiConfigError('请填写服务商提供的模型名称。');
  if (!/^[!-~]+$/u.test(key)) throw new BrowserAiConfigError('请输入有效的 API Key，去掉空格和换行。');
  if (typeof input.enabled !== 'boolean') throw new BrowserAiConfigError('AI 开关状态无效，请重新保存配置。');
  return { baseUrl, model, key, enabled: input.enabled };
}
