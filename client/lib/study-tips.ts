// Keep scheduling tips aligned with shared/study-session.ts and study-scheduling.ts.
// Short-term repeats use card gaps only; formal reviews are scheduled by study day.
export const STUDY_TIPS = [
  { id: 'mastery', title: '不需要再复习的词，可以标为已掌握', text: '点星标左侧的双勾图标即可标记。首次需要确认，每次标记后都可在 5 秒内撤销，给下一项评分或离开学习页后撤销结束。以后想再学，可在「我的 → 浏览词库 → 已掌握」中点「重新学习」，从下个学习日起按新内容安排。' },
  { id: 'again', title: '想不起来，就选「重来」', text: '新词或学习中的词会在再答 3 个词后重现；每个词当天最多作答 3 次，仍忘记就留到明天。没有其他可学词形成间隔时，也留到明天，不立即重复。' },
  { id: 'hard', title: '想起来有些吃力，选「困难」', text: '新词首次选「困难」，会在再答 8 个词后巩固一次；巩固时再选「困难」即可结束当天这轮。没有其他可学词形成间隔时，留到明天。评分仍保留为「困难」。' },
  { id: 'good', title: '正常想起来，选「良好」', text: '新词会在再答 15 个词后再见一次；巩固成功后安排到下一学习日。没有其他可学词形成间隔时，直接留到下一学习日。' },
  { id: 'easy', title: '很熟悉的词，可以选「简单」', text: '新词或学习中的词会直接安排到 3 天后复习；已进入长期复习的词，间隔会进一步拉长。' },
  { id: 'review', title: '复习间隔会随记忆变化', text: '长期复习时，「困难」小幅延长间隔，「良好」按记忆情况延长，「简单」留出更长间隔。按真实感受选择就好。' },
  { id: 'relearning', title: '旧词忘了，也可以重新巩固', text: '复习旧词时选「重来」，会在再答 10 个词后重现；随后选「困难」或「良好」可结束本轮。仍忘记时每词当天最多作答 3 次；无法形成间隔时留到明天，保留真实评分。' },
  { id: 'long-press', title: '长按句子，就能选词', text: '长按学习页的例句或任务里的对白，打开选词面板；点选英文单词，就能查看释义、听发音或收藏。' },
  { id: 'quest-study-word-highlights', title: '在剧情中标出可学词', text: '在「我的 → 设置 → 显示与阅读」开启「剧情中标记可学词」，任务正文里当前学习级别可加入学习的英文词会显示下划线；是否已收藏不影响标记。' },
  { id: 'multi-select', title: '一句话里的生词，可以一起收藏', text: '在选词面板中连续点选多个单词，再点底部收藏按钮即可批量收藏；再次点选同一个词可取消选中。' },
  { id: 'copy', title: '喜欢的例句，可以带走', text: '长按打开选词面板后，可以单独复制英文、译文，也可以一次复制双语句子。' },
  { id: 'quick-review', title: '今日词单，也能用来快速自测', text: '在「今日词单」里回顾学过的词，或开始快速自测；自测反馈只调整本轮顺序，不改变长期复习计划。' },
] as const;

export const STUDY_TIPS_EN = {
  mastery: {
    title: 'Stop reviewing words you know',
    text: 'Tap the double check next to the star. Only the first mark needs confirmation. Each mark can be undone for 5 seconds, until you rate another item or leave Study. To start over, choose Study again in Me → Browse vocabulary → Mastered. The item counts as new from the next study day.',
  },
  again: {
    title: 'Forgot the word? Choose Again',
    text: 'A word you are learning returns after three other answers. You can answer it up to three times today. If you still forget it or there are too few other words to create a gap, it returns tomorrow.',
  },
  hard: {
    title: 'Recalled it with effort? Choose Hard',
    text: 'The first Hard rating on a new word brings it back after eight other answers. Choose Hard again to finish that round for today. If there are too few words to create a gap, it returns tomorrow and keeps your Hard rating.',
  },
  good: {
    title: 'Recalled it normally? Choose Good',
    text: 'A new word returns after fifteen other answers. If you recall it again, it is due the next study day. If there are too few words to create a gap, it goes straight to the next study day.',
  },
  easy: {
    title: 'Know it well? Choose Easy',
    text: 'A word you are learning is due in three days. For a word already in long-term review, Easy gives it a longer interval.',
  },
  review: {
    title: 'Review intervals respond to your memory',
    text: 'In long-term review, Hard gives a small increase, Good extends the interval based on recall, and Easy gives you a longer break. Choose the rating that matches how well you remembered.',
  },
  relearning: {
    title: 'Relearn a word you forgot',
    text: 'Choose Again on a review word to see it after ten other answers. Hard or Good then finishes the round. You can answer it up to three times today. If there are too few words to create a gap, it returns tomorrow and keeps your rating.',
  },
  'long-press': {
    title: 'Press and hold to look up words',
    text: 'Press and hold a study example or quest line to open the word selection panel. Tap an English word to see its definition, hear its pronunciation, or save it.',
  },
  'quest-study-word-highlights': {
    title: 'Mark learnable words in quests',
    text: 'Turn on Mark learnable words in quests under My → Settings → Display & Reading. English words available at your selected study levels are underlined in quest text, whether or not you have saved them.',
  },
  'multi-select': {
    title: 'Save several words at once',
    text: 'Select several words in the word selection panel, then tap the save button at the bottom. Tap a selected word again to deselect it.',
  },
  copy: {
    title: 'Copy an example you like',
    text: 'Press and hold to open the word selection panel. Copy the English, the translation, or both together.',
  },
  'quick-review': {
    title: 'Quiz yourself on today’s words',
    text: 'Open Today’s words to revisit the words you studied or start a quick quiz. Quiz ratings affect the order of this quiz and leave your long-term review schedule intact.',
  },
} satisfies Record<(typeof STUDY_TIPS)[number]['id'], { title: string; text: string }>;
