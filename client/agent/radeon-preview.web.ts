import { normalizeAiBaseUrl } from './browser-ai-credential.web';
import { DEEPSEEK_MODEL, RADEON_BASE_URL, RADEON_MODEL } from './model-services';

export const RADEON_PREVIEW_PATH = '/api/local/radeon/chat/completions';

export function isLocalRadeonPreview() {
  return typeof window !== 'undefined' && window.location.protocol === 'http:'
    && ['127.0.0.1', 'localhost', '[::1]'].includes(window.location.hostname)
    && Boolean(window.document.head.querySelector('meta[name="primowords-radeon-preview"][content="local"]'));
}

// While typing, partial URLs are normal. Save always validates the full address.
export function draftBaseUrl(text: string) {
  try { return normalizeAiBaseUrl(text); }
  catch { return null; }
}

export function suggestedModel(address: string, model: string) {
  return draftBaseUrl(address) === RADEON_BASE_URL && model.trim() === DEEPSEEK_MODEL ? RADEON_MODEL : model;
}
