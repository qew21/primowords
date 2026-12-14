import type { AppLocale } from '../../shared/preferences';
import { PROFILE_HELP } from './profile-help';
import { STUDY_TIPS, STUDY_TIPS_EN } from './study-tips';

type HelpText = { title: string; text: string };
type HelpItem = { id: string } & Record<AppLocale, HelpText>;

export const LEARNING_HELP: readonly HelpItem[] = [
  {
    id: 'new-word-order',
    zh: { title: '按词频、字母或随机顺序学新词', text: '在「我的 → 新词顺序」选择排列方式。「常用词优先」按 COCA 词频从所有已选级别挑选新词，无排名的词放在最后。收藏词仍优先。' },
    en: { title: 'Choose the order of new words', text: 'Go to My account → New word order. Most frequent first uses COCA ranks across your selected levels and places unranked words last. Favorite words still come first.' },
  },
  {
    id: 'offline-study',
    zh: { title: '出门前准备离线学习', text: '登录后联网打开「学习」，让 App 准备当前词库的离线资料。断网时可继续学词和评分，恢复联网后会补同步记录。' },
    en: { title: 'Get ready to study offline', text: 'Sign in and open Study while online to prepare your current deck. You can keep studying and rating cards offline. Your progress syncs when you reconnect.' },
  },
  {
    id: 'sentence-sharing',
    zh: { title: '把喜欢的句子做成海报', text: '长按任务对白或收藏句子，点选词面板上的分享图标。预览后即可分享或下载图片。扫海报上的二维码可查看公开原句，有配音时还可听原声。' },
    en: { title: 'Turn a sentence into a shareable poster', text: 'Press and hold a quest line or saved sentence, then tap Share in the word panel. Preview the poster to share or download it. The QR code opens the public sentence, with audio playback when available.' },
  },
  ...STUDY_TIPS.map(({ id, title, text }) => ({ id, zh: { title, text }, en: STUDY_TIPS_EN[id] })),
];

export const readingHelp = LEARNING_HELP.filter(item => ['sentence-sharing', 'copy'].includes(item.id));
export const readingProfileHelp = PROFILE_HELP.filter(group => !('studyOnly' in group));

function startupItems(study: boolean): readonly HelpItem[] {
  return [
    ...(study ? LEARNING_HELP : readingHelp),
    ...(study ? PROFILE_HELP : readingProfileHelp).flatMap(({ items }) => items.map(({ title, text }) => ({
      id: `profile:${title.en}`,
      zh: { title: title.zh, text: text.zh },
      en: { title: title.en, text: text.en },
    }))),
  ];
}

const allItems = startupItems(true);
const readerItems = startupItems(false);

export function nextStartupHelp(lastShownId: string | null, study = true): HelpItem {
  const items = study ? allItems : readerItems;
  const lastIndex = items.findIndex(item => item.id === lastShownId);
  return items[(lastIndex + 1) % items.length];
}
