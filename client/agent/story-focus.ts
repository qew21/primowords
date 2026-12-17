import type { QuestDetail } from '../types/genshin';

export type StoryFocus = 'members' | 'cause';

const MEMBER_QUESTION = /哪几(?:位|个|人|种|支|家|派)|哪[一二三四五六七八九十\d]+(?:位|个|人|种|支|家|派)|分别(?:为|有|是)|都有谁|成员有|哪些(?:人|成员|流派)|\b(?:who (?:are|were)|members of|list (?:all |the )|name (?:all |the ))\b/iu;
const CAUSE_QUESTION = /为什么|为何|什么原因|怎么会|\b(?:why|what caused|how come)\b/iu;
// A short group label is useful when the dialogue omits its owner. Only use
// labels actually present in the question or plan, never a predicted roster.
const ZH_GROUP = /[二三四五六七八九十两\d]+(?:大|位|名|个|支|方)?[\p{Script=Han}]{1,5}$/u;
const EN_GROUP = /\b(?:two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\d+) [a-z][a-z'-]*s\b/iu;

export function groupLabel(term: string) {
  return term.match(ZH_GROUP)?.[0] ?? term.match(EN_GROUP)?.[0];
}

export function focusStoryQuestion(question: string, hint?: StoryFocus) {
  if (hint) return hint;
  if (CAUSE_QUESTION.test(question)) return 'cause';
  if (MEMBER_QUESTION.test(question)) return 'members';
  return undefined;
}

export function memberTerms(question: string, seeds: string[], requested: boolean) {
  const head = question.replace(/^(?:请|可以)?(?:介绍一下|介绍|说说|讲讲|请问)?/u, '')
    .split(/(?:是?具体|都有|分别|包括|有哪|是哪|是谁|[？?。！!，,])/u)[0].trim();
  const literal = head.match(/^[\p{Script=Han}]{0,6}[二三四五六七八九十两\d]+(?:大|位|名|个|支|方)?[\p{Script=Han}]{1,4}$/u)?.[0]
    ?? question.match(EN_GROUP)?.[0]?.toLowerCase();
  if (!requested && (!literal || !/^(?:请|可以)?(?:介绍|说说|讲讲)|\b(?:introduce|tell me about)\b/iu.test(question)
    || (literal === groupLabel(literal) && !EN_GROUP.test(literal)))) return [];
  const terms = literal ? [literal, ...seeds] : seeds;
  const labels = terms.flatMap(term => {
    const label = groupLabel(term);
    if (!label) return [];
    const owner = term.slice(0, term.indexOf(label)).replace(/的$/u, '');
    return [label, ...(/^[\p{Script=Han}]{2,8}$/u.test(owner) ? [owner] : [])];
  });
  return [...(literal ? [literal] : []), ...labels];
}

// If a numbered name has no hits, check whether the same owner and noun
// actually occur with a different number. Never substitute an assumed count.
export function relatedGroupLabel(terms: string[], quests: QuestDetail[]) {
  const label = terms.find(term => groupLabel(term) === term && ZH_GROUP.test(term));
  if (!label) return;
  const noun = label.replace(/^[二三四五六七八九十两\d]+/u, '');
  const owners = terms.filter(term => /^[\p{Script=Han}]{2,8}$/u.test(term) && !groupLabel(term));
  const alternatives = new Set<string>();
  for (const owner of owners) {
    const pattern = new RegExp(owner + '的?[「『]?([二三四五六七八九十两\\d]+' + noun + ')', 'u');
    for (const quest of quests) {
      for (const line of quest.dialogue) {
        const match = line.text.zh?.match(pattern)?.[1];
        if (match && match !== label) alternatives.add(match);
      }
    }
  }
  if (alternatives.size === 1) return [...alternatives][0];
}

const MEMBER = /之一|之首|位列|列为|成员|分别(?:是|为)|另外.{1,3}位|最后一|其中.{0,3}位|共有.{1,3}[位人个]|\b(?:one of|among|members? of|the (?:other|last|first) (?:\w+ )?of|consist(?:s|ed)? of|comprise[sd]?)\b/iu;
const NAME = /(?:这|那).{0,2}位|[「『][^」』]{2,24}[」』].{2,8}[，。]|同僚|名叫|名为|名字是|\b(?:named|known as|called|this (?:one|is)|these are|the (?:first|last) is)\b/iu;
const LIST = /、[^。、]{1,24}、|(?:[「『][^」』]+[」』][^。]{1,16}){3}|[A-Z][a-z]+, (?:[A-Z][a-z]+, )+(?:and )?[A-Z][a-z]+/u;
const CAUSE = /因为|为了|要让|只有|唯有|一旦|否则|所以|因此|不能让|必须|只要|才[能是]|的话.{0,12}(?:会|无法)|\b(?:because|so that|in order to|otherwise|if .{2,60}(?:would|will|could)|the only way|had to|must)\b/iu;
const CONSEQUENCE = /(?:一旦|否则|若是|如果|倘若).{1,45}(?:就会|将会|无法|不能|只[有能]|便会)|\b(?:if|unless|should) .{3,72}, .{0,36}(?:would|will|cannot|won't)\b/iu;

type Dialogue = QuestDetail['dialogue'];
const content = (line: Dialogue[number]) => [line.text.zh, line.text.en].join('\n');

// Keep real line IDs even for non-consecutive introductions. Context never
// crosses a conversation boundary, and a list can be in the reply to a question.
export function memberContext(dialogue: Dialogue, index: number) {
  const line = dialogue[index];
  const neighbors: Array<{ index: number; score: number }> = [];
  let nextList = false;
  for (let i = Math.max(0, index - 10); i <= Math.min(dialogue.length - 1, index + 10); i++) {
    if (i === index || dialogue[i].talkId !== line.talkId) continue;
    const text = content(dialogue[i]);
    const distance = Math.abs(i - index);
    const list = LIST.test(text);
    if (i > index && distance <= 2 && list) nextList = true;
    const naming = NAME.test(text);
    const titled = naming && /[「『]|[A-Z][a-z]+ the [A-Z]/u.test(text);
    const score = (list && distance <= 2) || titled ? 4 : naming ? 3 : distance === 1 ? 2 : 0;
    if (score) neighbors.push({ index: i, score: score * 12 - distance });
  }
  const text = content(line);
  const introduces = /之首|(?:之一|最后一.|另外.{1,3}位)[，、：]|(?:分别|乃是).{0,6}[：:]|(?:one of|last of|other) the [\w ]+,/iu.test(text);
  const score = (LIST.test(text) || nextList ? 12 : 0) + (MEMBER.test(text) ? 10 : 0)
    + (introduces ? 9 : 0) + (NAME.test(text) ? 3 : 0)
    - (/[?？]\s*$|根本不是|不会是|难道|maybe|wasn't|isn't|也许|\bbelongs? to\b/imu.test(text) ? 5 : 0);
  return { score, indexes: [index, ...neighbors.sort((a, b) => b.score - a.score)
    .slice(0, 5).map(row => row.index)].sort((a, b) => a - b) };
}

export function causeScore(dialogue: Dialogue, index: number) {
  let score = 0;
  let condition = false;
  let requirement = false;
  for (let i = Math.max(0, index - 3); i <= Math.min(dialogue.length - 1, index + 3); i++) {
    if (dialogue[i].talkId !== dialogue[index].talkId) continue;
    const text = content(dialogue[i]);
    if (CONSEQUENCE.test(text)) condition = true;
    if (/必须|务必|不能让|不可让|一定要|不得不|\b(?:must|have to|need (?:you )?to|make sure)\b/iu.test(text)) requirement = true;
    if (CAUSE.test(text)) score += i === index ? 5 : 2;
  }
  const purpose = /为了|要让|目的是|才[能是]|唯有|\b(?:in order (?:to|that)|so that|the only way)\b/iu.test(content(dialogue[index]));
  return Math.min(10, score) + (condition ? (requirement ? 13 : 6) : 0) + (purpose ? 5 : 0)
    - (/[?？]\s*$/mu.test(content(dialogue[index])) ? 6 : 0);
}
