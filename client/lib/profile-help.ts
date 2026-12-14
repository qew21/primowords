export const PROFILE_HELP = [
  {
    studyOnly: true,
    title: { zh: '学习范围', en: 'Study scope' },
    items: [
      {
        title: { zh: '学习范围与每日新学', en: 'Study levels and daily new items' },
        text: {
          zh: '选择要学的单词级别和原神词组，点「完成」保存。每日新学可设为 1–200 个单词。词组的新学数量单独计算，但会与单词一起出现在学习队列中。',
          en: 'Choose word levels and Genshin phrase sets, then tap Done. Set a daily goal of 1–200 new words. Phrases have a separate allowance and appear in the same study queue.',
        },
      },
      {
        title: { zh: '过滤非原神例句', en: 'Filter non-Genshin examples' },
        text: {
          zh: '开启后，学习队列会筛掉没有原神对白例句的单词。可学单词因此变少，想恢复完整的学习范围时可以关闭。',
          en: 'Turn this on to limit the study queue to words with Genshin dialogue examples. Turn it off to study from the full range of words in your selected levels.',
        },
      },
      {
        title: { zh: '浏览词库、收藏词库与收藏句子', en: 'Browse vocabulary, favorite vocabulary, and saved sentences' },
        text: {
          zh: '「浏览词库」可查找所选级别的词条。「收藏词库」集中查看收藏的单词。「收藏句子」可回看从对白、语音或其他正文中收藏的句子和片段。',
          en: 'Browse vocabulary lets you look up words in your selected levels. Favorite vocabulary lists the words you saved. Saved sentences collects lines and passages you saved while reading.',
        },
      },
      {
        title: { zh: '单词笔记', en: 'Word notes' },
        text: {
          zh: '开启后，可在学习卡上为单词记录自己的理解或记忆提示。笔记仅自己可见。',
          en: 'Enable word notes to record your own explanations or memory cues on study cards. Your notes are private.',
        },
      },
      {
        title: { zh: '牛津释义', en: 'Oxford definitions' },
        text: {
          zh: '开启后，有牛津词条的单词会在学习卡上显示更完整的释义。词性和义项排在同一段内，用分号分隔。没有牛津词条的单词继续显示默认释义。',
          en: 'Turn this on to see fuller definitions on study cards wherever an Oxford entry is available. Parts of speech and meanings appear in one paragraph with semicolon separators. Other words use the default definition.',
        },
      },
    ],
  },
  {
    studyOnly: true,
    title: { zh: '复习方式', en: 'Review' },
    items: [
      {
        title: { zh: '评分前显示答案', en: 'Show answer before rating' },
        text: {
          zh: '选「先看答案」时，翻开答案后再评分。选「跳过答案」时，可以直接按记忆情况评分。',
          en: 'Choose Show to reveal the answer before rating. Choose Skip to rate directly based on what you recall.',
        },
      },
      {
        title: { zh: '评分按钮', en: 'Rating buttons' },
        text: {
          zh: '四档提供「重来」「困难」「良好」「简单」，适合区分记忆的熟悉程度。二档只需判断有没有想起来。',
          en: 'Four buttons let you distinguish Again, Hard, Good, and Easy. With two buttons, simply choose whether you recalled the item.',
        },
      },
      {
        title: { zh: 'FSRS 智能排程', en: 'FSRS scheduler' },
        text: {
          zh: '可在「现有」和「FSRS」之间切换。FSRS 根据复习记录和评分估计记忆情况，安排下次复习。',
          en: 'Choose between Classic and FSRS. FSRS estimates how well you remember an item from your review history and ratings to schedule its next review.',
        },
      },
    ],
  },
  {
    title: { zh: '显示与阅读', en: 'Display and reading' },
    items: [
      {
        title: { zh: '背单词与界面语言', en: 'Word study and app language' },
        text: {
          zh: '在「我的」中切换中文或英文界面。关闭「背单词」会隐藏学习和数据页，阅读、听语音和查词仍可使用。重新开启后保留原来的级别和进度。',
          en: 'In Me, choose Chinese or English. Turn off Word study to hide Study and Stats. Reading, audio and dictionary lookup stay available. Turning it back on restores your plan and progress.',
        },
      },
      {
        title: { zh: '外观与剧情字体', en: 'Appearance and dialogue text size' },
        text: {
          zh: '外观可跟随系统，也可以固定为浅色或深色。「剧情字体」用于调整剧情正文大小，选字号时可以先看预览。',
          en: 'Follow your device theme or choose Light or Dark. Use Dialogue text size to preview and adjust the size of dialogue text.',
        },
      },
      {
        title: { zh: '单手模式', en: 'One-handed mode' },
        text: {
          zh: '阅读时长按句子打开选词面板。单手模式把可点选的句子放在下方，释义放在上方，方便用拇指选词。',
          en: 'Press and hold a sentence to open the word selection panel. One-handed mode puts the tappable sentence below the definition for easier thumb access.',
        },
      },
      {
        title: { zh: '剧情语音与例句自动播放', en: 'Dialogue voice and example autoplay' },
        text: {
          zh: '「剧情语音」可切换英语或日语配音。「例句自动播放」开启后，学习时显示有音频的例句便会自动播放。',
          en: 'Choose English or Japanese dialogue audio. Turn on Autoplay examples to hear examples with audio when they are shown on study cards.',
        },
      },
      {
        title: { zh: '自动播放定时关闭', en: 'Autoplay sleep timer' },
        text: {
          zh: '可选预设时长，也可自定义 1–180 分钟。计时从自动播放开始，切到后台或锁屏后继续，到点停止自动播放。',
          en: 'Choose a preset or enter 1–180 minutes. The countdown starts with autoplay, continues in the background or with the screen locked, and ends autoplay when time is up.',
        },
      },
      {
        title: { zh: '播放历史', en: 'Playback history' },
        text: {
          zh: '本机记录最近播放过的任务对白和角色语音。点一条记录，可回到对应内容的上次播放位置。',
          en: 'Recent quest dialogue and character voice playback is saved on this device. Tap a record to return to your last position.',
        },
      },
    ],
  },
  {
    title: { zh: '账户与支持', en: 'Account and support' },
    items: [
      {
        title: { zh: '账户管理', en: 'Account management' },
        text: {
          zh: '点「我的」右上角的账户管理，可修改昵称或密码、查看通知与公告，也可以退出登录或删除账号。退出登录会清除本机登录状态，学习记录仍保留在账户中。删除账号是永久操作。',
          en: 'Open Account management at the top of My account to edit your nickname, change your password, view notifications, sign out, or delete your account. Signing out clears your session on this device. Deleting your account is permanent.',
        },
      },
      {
        title: { zh: '关于与反馈', en: 'About and feedback' },
        text: {
          zh: '在「关于」可查看用户协议和隐私政策，打开「交流反馈」获取联系方式，或点「检查更新」查看是否有新版本。',
          en: 'Open About to read the User Agreement or Privacy Policy, find contact details under Community & feedback, or check for a new version.',
        },
      },
    ],
  },
] as const;
