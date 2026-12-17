import { publicClientConfig } from '../lib/public-client-config';
import { webContentUrl } from '../lib/web-content-url.web';
export const revision = process.env.EXPO_PUBLIC_READING_QUESTION_REVISION;
export async function readQuestionRecord(id: number) {
  if (!revision || !/^[a-f0-9]{20}$/.test(revision)) {
    throw new Error('当前任务没有匹配的阅读题包，请检查本地内容。');
  }
  const path = webContentUrl(publicClientConfig.contentRevision, `reading-questions/${revision}/${id}.json`);
  const response = await fetch(path, { credentials: 'same-origin', cache: 'no-cache' });
  if (!response.ok) throw new Error('读取阅读题失败，请重试。');
  return response.json();
}
