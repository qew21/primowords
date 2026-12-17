export const DEEPSEEK_BASE_URL = 'https://api.deepseek.com/v1';
export const DEEPSEEK_MODEL = 'deepseek-flash';
export const RADEON_BASE_URL = 'https://developer.amd.com.cn/radeon/api/v1';
export const RADEON_ENDPOINT = RADEON_BASE_URL + '/chat/completions';
export const RADEON_MODEL = 'DeepSeek-V4.1-Flash';

export const WEB_MODEL_SERVICES = [
  { label: 'DeepSeek', thinkingFormat: 'native', baseUrl: DEEPSEEK_BASE_URL, model: DEEPSEEK_MODEL, consoleUrl: 'https://platform.deepseek.com/api_keys' },
  { label: '硅基流动', thinkingFormat: 'boolean', baseUrl: 'https://api.siliconflow.cn/v1', model: 'Qwen/Qwen3-32B', consoleUrl: 'https://cloud.siliconflow.cn/account/ak' },
  { label: '智谱 GLM', thinkingFormat: 'object', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4.7-flash', consoleUrl: 'https://bigmodel.cn/usercenter/proj-mgmt/apikeys' },
  { label: 'Kimi', thinkingFormat: 'object', baseUrl: 'https://api.moonshot.cn/v1', model: 'kimi-k2.5', consoleUrl: 'https://platform.moonshot.cn/console/api-keys' },
  { label: '通义千问', thinkingFormat: 'boolean', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus', consoleUrl: 'https://bailian.console.aliyun.com/' },
] as const;
