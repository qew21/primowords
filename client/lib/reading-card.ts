import type { ReadingCardInput } from './personal-deck';

export async function createReadingCard(_account: string, _card: ReadingCardInput): Promise<'added'|'existing'> {
  throw new Error('本机个人牌组目前仅支持 Web。');
}
