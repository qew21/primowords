import { getWebContentLexicalData, initializeWebContentStudyData } from './web-content-study-data';
import { webContentUrl } from './web-content-url.web';
import { publicClientConfig } from './public-client-config';

export async function initializeBundledWordAudio() {
  await initializeWebContentStudyData('lexical');
}

export async function getBundledWordAudioUri(filename: string) {
  const index = getWebContentLexicalData().bundledWordAudioIndex;
  if (!Object.values(index.words).includes(filename)) return null;
  const revision = publicClientConfig.contentRevision;
  if (!revision) throw new Error('静态内容版本未配置，请重新生成匹配的 Web 内容。');
  return webContentUrl(revision, `word-audio/${encodeURIComponent(filename)}`);
}
