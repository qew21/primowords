import type { StoryLanguage } from './story-language';

const descriptions = {
  stopped: { zh: '已停止回答。', en: 'The answer was stopped.' },
  timeout: { zh: '回答等待超时，请重试。', en: 'The answer took too long. Please try again.' },
  credential: { zh: '无法连接模型账号，请检查 AI 服务设置。', en: 'Could not access the model account. Check your AI settings.' },
  configuration: { zh: 'DeepSeek 服务暂不可用，请稍后重试。', en: 'DeepSeek is unavailable. Please try again later.' },
  filtered: { zh: '此内容未通过安全检查，请换一个学习问题。', en: 'This response was blocked for safety. Try a different study question.' },
  balance: { zh: 'DeepSeek 账户可用额度不足。你仍可正常使用其他学习功能。', en: 'Insufficient DeepSeek balance. Other study features remain available.' },
  network: { zh: '暂时连不上模型服务，请检查网络后重试。', en: 'Could not reach the model service. Check your connection and try again.' },
  'rate-limit': { zh: '模型服务暂时繁忙或已达到用量限制，请稍后重试。', en: 'The model service is busy or has reached its usage limit. Try again shortly.' },
  unknown: { zh: '这次没能完成回答，请重试。', en: 'I could not finish this answer. Please try again.' },
};

export type StoryFailureKind = keyof typeof descriptions;

export function storyFailureMessage(kind: StoryFailureKind | undefined, language: StoryLanguage = 'zh') {
  return (descriptions[kind ?? 'unknown'] ?? descriptions.unknown)[language];
}
