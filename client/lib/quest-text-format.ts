import type { QuestLocalizedText } from '../types/genshin';

export type QuestTextDisplayLanguage = 'en' | 'zh' | 'ja' | 'ko';

type TravelerGender = 'male' | 'female';

// All locally bundled quest audio uses the female Traveler; MATEAVATAR is the opposite-sex twin.
const DEFAULT_TRAVELER_GENDER: TravelerGender = 'female';

// CHS values documented from archived gameplay in https://github.com/kqwyf/GenshinTexts.
const simplifiedChineseSexproValues: Record<string, string> = {
  INFO_MALE_PRONOUN_BIGBROTHER: '大哥哥',
  INFO_FEMALE_PRONOUN_BIGSISTER: '大姐姐',
  INFO_MALE_PRONOUN_BROTHER: '哥哥',
  INFO_FEMALE_PRONOUN_BROTHER: '哥哥',
  INFO_MALE_PRONOUN_SISTER: '妹妹',
  INFO_FEMALE_PRONOUN_SISTER: '妹妹',
  INFO_FEMALE_PRONOUN_SISTERA: '姐姐',
  INFO_FEMALE_PRONOUN_HE: '他',
  INFO_MALE_PRONOUN_HE: '他',
  INFO_FEMALE_PRONOUN_SHE: '她',
  INFO_MALE_PRONOUN_SHE: '她',
  INFO_FEMALE_PRONOUN_HER: '她',
  INFO_MALE_PRONOUN_HIM: '他',
  INFO_FEMALE_PRONOUN_HER_UPPER_OBJECT: '她',
  INFO_MALE_PRONOUN_HIM_UPPER_OBJECT: '他',
  INFO_FEMALE_PRONOUN_AUNT: '阿姨',
  INFO_MALE_PRONOUN_UNCLE: '叔叔',
  INFO_MALE_PRONOUN_BOY: '少年',
  INFO_FEMALE_PRONOUN_GIRL: '少女',
  INFO_MALE_PRONOUN_BOYA: '小哥',
  INFO_FEMALE_PRONOUN_GIRLA: '老妹',
  INFO_FEMALE_PRONOUN_GIRLB: '姑娘',
  INFO_FEMALE_PRONOUN_GIRLC: '小姐',
  INFO_MALE_PRONOUN_BOYC: '先生',
  INFO_MALE_PRONOUN_BOYE: '小伙子',
  INFO_FEMALE_PRONOUN_GIRLE: '小姑娘',
  INFO_FEMALE_PRONOUN_GIRLF: '女士',
  INFO_MALE_PRONOUN_BOYD: '王子',
  INFO_FEMALE_PRONOUN_BOYD: '王子',
  INFO_MALE_PRONOUN_GIRLD: '公主',
  INFO_FEMALE_PRONOUN_GIRLD: '公主',
  INFO_MALE_PRONOUN_HERO: '男一号',
  INFO_FEMALE_PRONOUN_HEROINE: '女一号',
  INFO_MALE_PRONOUN_YING: '荧',
  INFO_FEMALE_PRONOUN_YING: '荧',
  INFO_MALE_PRONOUN_KONG: '空',
  INFO_FEMALE_PRONOUN_KONG: '空',
  INFO_MALE_PRONOUN_XIABOY: '少侠',
  INFO_FEMALE_PRONOUN_XIAGIRL: '女侠',
  INFO_MALE_PRONOUN_BROANDSIS: '哥哥姐姐',
  INFO_FEMALE_PRONOUN_SISANDSIS: '两位姐姐',
  INFO_FEMALE_PRONOUN_CUTEBIGSISTER: '大捷洁',
  INFO_MALE_PRONOUN_Twins2Male: '这也是我妹妹头上的花。',
  INFO_FEMALE_PRONOUN_Twins2Female: '这种花自我苏醒便戴在我的头上。',
};

function fallbackSexproValue(option: string) {
  return `[${option}]`;
}

function formatSexproToken(actor: string, optionsText: string, language: QuestTextDisplayLanguage) {
  const options = optionsText.split('|').map((option) => option.trim());
  if (options.length !== 2 || options.some((option) => !option)) {
    return `{${actor}#SEXPRO[${optionsText}]}`;
  }

  const travelerGender = actor === 'PLAYERAVATAR'
    ? DEFAULT_TRAVELER_GENDER
    : DEFAULT_TRAVELER_GENDER === 'female' ? 'male' : 'female';
  // SEXPRO stores male first and female second. MATEAVATAR is the traveler's twin.
  const selectedOption = options[travelerGender === 'male' ? 0 : 1];
  if (language === 'zh') {
    return simplifiedChineseSexproValues[selectedOption] ?? fallbackSexproValue(selectedOption);
  }

  // Other language mappings are not bundled locally; keep the selected game key visible.
  return fallbackSexproValue(selectedOption);
}

export function stripQuestRuby(text: string) {
  return text.includes('{RUBY#') ? text.replace(/\{RUBY#\[[DS]\][^{}]*\}/g, '') : text;
}

export function stripLocalizedQuestRuby<T extends QuestLocalizedText>(text: T): T {
  const en = stripQuestRuby(text.en);
  const zh = stripQuestRuby(text.zh);
  const ja = text.ja === undefined ? undefined : stripQuestRuby(text.ja);
  const ko = text.ko === undefined ? undefined : stripQuestRuby(text.ko);
  if (en === text.en && zh === text.zh && ja === text.ja && ko === text.ko) return text;
  return { ...text, en, zh, ...(ja === undefined ? {} : { ja }), ...(ko === undefined ? {} : { ko }) };
}

export function formatQuestDisplayText(text: string, language: QuestTextDisplayLanguage) {
  return stripQuestRuby(text)
    .replace(/^#/, '')
    .replace(/\{REGEX#UNICODE\[([\da-f]{4,6})\]\}/gi, (_token, code: string) => `[${code.toUpperCase()}]`)
    .replace(/\{(PLAYERAVATAR|MATEAVATAR)#SEXPRO\[([^\]]+)\]\}/g, (_token, actor: string, options: string) => formatSexproToken(actor, options, language));
}
