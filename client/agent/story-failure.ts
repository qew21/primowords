import type { StoryLanguage } from './story-language';

const descriptions = {
  stopped: { zh: '已停止回答。', en: 'The answer was stopped.' },
  timeout: { zh: '回答等待超时，请重试。', en: 'The answer took too long. Please try again.' },
  credential: { zh: '无法连接模型账号，请检查 AI 服务设置。', en: 'Could not access the model account. Check your AI settings.' },
  configuration: { zh: '未找到对应的模型服务，请在「我的 → AI」检查服务地址和模型名称。', en: 'Model service not found. Check the service URL and model name in AI settings.' },
  'radeon-preview': { zh: 'AMD Radeon 需要使用本机预览。请从本机打开预览，或在 AI 设置中更换服务。', en: 'Open the local preview to use AMD Radeon, or choose another provider in AI settings.' },
  'radeon-model': { zh: '模型名称与服务不匹配。请在「我的 → AI」选择 AMD Radeon 并保存。', en: 'This model name is for a different service. Select AMD Radeon in AI settings and save.' },
  network: { zh: '暂时连不上模型服务，请检查网络后重试。', en: 'Could not reach the model service. Check your connection and try again.' },
  'rate-limit': { zh: '模型服务暂时繁忙或已达到用量限制，请稍后重试。', en: 'The model service is busy or has reached its usage limit. Try again shortly.' },
  unknown: { zh: '这次没能完成回答，请重试。', en: 'I could not finish this answer. Please try again.' },
};

export type StoryFailureKind = keyof typeof descriptions;

export function storyFailureMessage(kind: StoryFailureKind | undefined, language: StoryLanguage = 'zh') {
  return (descriptions[kind ?? 'unknown'] ?? descriptions.unknown)[language];
}
