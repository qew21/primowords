import { DEEPSEEK_BASE_URL, DEEPSEEK_MODEL } from './model-services';
export const DEFAULT_AI_BASE_URL = DEEPSEEK_BASE_URL;
export const DEFAULT_AI_MODEL = DEEPSEEK_MODEL;
export const BROWSER_AI_CHANGE_EVENT = 'primowords-ai-settings-changed';

export type BrowserAiConfig = { baseUrl: string; model: string; enabled: boolean; key: string };
export type BrowserAiPreview = Omit<BrowserAiConfig, 'key'> & { maskedKey: string; revision: string };

export class BrowserAiConfigError extends Error {}

export function validateAiConfig(input: BrowserAiConfig): BrowserAiConfig {
  if (input.baseUrl !== DEFAULT_AI_BASE_URL || input.model !== DEFAULT_AI_MODEL) {
    throw new BrowserAiConfigError('仅支持 DeepSeek 官方服务，请清除配置后重新设置。');
  }
  const key = input.key.trim();
  if (!/^[!-~]+$/u.test(key)) throw new BrowserAiConfigError('请输入有效的 DeepSeek API Key，去掉空格和换行。');
  if (typeof input.enabled !== 'boolean') throw new BrowserAiConfigError('AI 开关状态无效，请重新保存配置。');
  return { baseUrl: DEFAULT_AI_BASE_URL, model: DEFAULT_AI_MODEL, key, enabled: input.enabled };
}
