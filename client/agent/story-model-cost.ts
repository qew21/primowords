import { DEEPSEEK_BASE_URL, DEEPSEEK_MODEL } from './model-services';
import type { StoryModelUsage } from './story-agent';

export type StoryModelCost = { unit: 'CNY' | 'pts'; minimum: number; maximum: number };

export function estimateStoryModelCost(endpoint: string, model: string, usage: StoryModelUsage): StoryModelCost | undefined {
  const cached = usage.cacheHitInputTokens;
  const uncached = usage.inputTokens - cached;
  const output = usage.outputTokens;
  // https://api-docs.deepseek.com/zh-cn/quick_start/pricing/
  // The range accounts for the posted off-peak and peak rates.
  if (endpoint === DEEPSEEK_BASE_URL + '/chat/completions' && model === DEEPSEEK_MODEL) {
    const offPeak = (uncached + cached * 0.02 + output * 4) / 1_000_000;
    return { unit: 'CNY', minimum: offPeak, maximum: offPeak * 2 };
  }
  return undefined;
}

export function formatStoryModelCost(cost: StoryModelCost) {
  const formatAmount = (amount: number) => {
    const value = amount > 0 && amount < 0.000001 ? '<0.000001' : Number(amount.toFixed(6)).toString();
    if (cost.unit !== 'CNY') return value;
    return value.startsWith('<') ? '<¥0.000001' : '¥' + value;
  };
  const minimum = formatAmount(cost.minimum);
  const maximum = formatAmount(cost.maximum);
  return (minimum === maximum ? minimum : minimum + '–' + maximum) + (cost.unit === 'pts' ? ' pts' : '');
}
