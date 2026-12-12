export async function createReadingCard(_account: string, _card: {
  word: string; definition: string; example?: string; translation?: string; source?: string; sourceId?: string;
}): Promise<'added'|'existing'> {
  throw new Error('本机个人牌组目前仅支持 Web。');
}
