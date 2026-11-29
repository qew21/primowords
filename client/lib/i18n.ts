import siteConfig from '../../shared/public-site-config.json';

export type Locale = 'en' | 'zh';

export const locales: Locale[] = ['en', 'zh'];
export const defaultLocale: Locale = 'zh';

export const translations = {
  en: {
    app: {
      title: siteConfig.productTitleEn,
      study: 'Study',
      statistics: 'Statistics',
      settings: 'Settings',
      changeDeck: 'Change Deck',
    },
    study: {
      front: 'Front',
      back: 'Back',
      showAnswer: 'Show Answer',
      hideAnswer: 'Hide Answer',
      example: 'Example',
      audio: 'Audio',
      difficulty: {
        again: 'Again',
        hard: 'Hard',
        good: 'Good',
        easy: 'Easy',
      },
      noCards: 'No cards available',
      loading: 'Loading study set...',
      cardProgress: 'Card {current} of {total}',
      newCard: 'New Card',
      memoryNoteTitle: 'My word note',
      memoryNotePlaceholder: 'Add a note for this word...',
      memoryNotePrivate: 'Only you can see this note.',
      editMemoryNote: 'Edit note',
      saveMemoryNote: 'Save',
      savingMemoryNote: 'Saving…',
    },
    stats: {
      title: 'Statistics',
      totalCards: 'Total Cards',
      studied: 'Studied',
      due: 'Due',
      new: 'New',
      retention: 'Retention Rate',
      loading: 'Loading statistics...',
      studyHeatmap: 'Study Heatmap',
      achievements: 'Achievements',
      streakDays: 'Streak Days',
      totalLearned: 'Total Learned',
      studyDays: 'Study Days',
      duration: 'Duration',
      today: 'Today',
      less: 'Less',
      more: 'More',
      noData: 'No study data yet. Start studying to see your progress!',
    },
    auth: {
      signIn: 'Sign in',
      signUp: 'Sign up',
      email: 'Email',
      password: 'Password',
      name: 'Name (optional)',
      signOut: 'Sign Out',
    },
    feedback: {
      title: 'Feedback',
      submit: 'Submit',
      close: 'Close',
      typeLabel: 'Feedback type',
      typeBug: 'Bug report',
      typeFeature: 'Feature request',
      typeSuggestion: 'Suggestion',
      typeOther: 'Other',
      defaultTitle: 'User feedback',
      titleLabel: 'Title',
      contentLabel: 'Details',
      titlePlaceholder: 'Title',
      contentPlaceholder: 'Describe the issue or suggestion',
      submitting: 'Submitting...',
      attachLogs: 'Attach recent 10-minute logs ({count} lines)',
      attachImages: 'Choose images',
      attachVideo: 'Choose video',
      pickingImages: 'Selecting images…',
      pickingVideo: 'Selecting video…',
      selectedImageSummary: '{count} images · {size} / 8 MB total',
      selectedVideoSummary: 'Video · {size} / 16 MB',
      removeAttachment: 'Remove',
      attachmentLimit: 'Up to 10 images (8 MB total) or one video (16 MB).',
      attachmentTooMany: 'Choose no more than 10 images.',
      attachmentImagesTooLarge: 'Selected images exceed 8 MB total. Remove some images and try again.',
      attachmentVideoTooLarge: 'Choose one video no larger than 16 MB.',
      attachmentModeConflict: 'Images and video cannot be combined. Remove the current attachment before switching.',
      attachmentUnavailable: 'This file could not be read. Select it again.',
      attachmentUnsupported: 'This file format is not supported. Choose another file.',
      attachmentSaved: 'Your feedback and attachment were saved. The notification email could not be sent.',
      logsAttached: 'Recent logs will be attached ({count} lines)',
      exportLogs: 'Save full logs as TXT',
      exportingLogs: 'Saving logs...',
      logsExported: 'Logs saved',
    },
  },
  zh: {
    app: {
      title: siteConfig.productNameZh,
      study: '学习',
      statistics: '统计',
      settings: '设置',
      changeDeck: '更换卡组',
    },
    study: {
      front: '正面',
      back: '背面',
      showAnswer: '显示答案',
      hideAnswer: '隐藏答案',
      example: '例句',
      audio: '音频',
      difficulty: {
        again: '重来',
        hard: '困难',
        good: '良好',
        easy: '简单',
      },
      noCards: '没有可用卡片',
      loading: '加载学习集...',
      cardProgress: '第 {current} 张，共 {total} 张',
      newCard: '新卡',
      memoryNoteTitle: '我的单词笔记',
      memoryNotePlaceholder: '记录这个单词的笔记…',
      memoryNotePrivate: '仅自己可见',
      editMemoryNote: '编辑笔记',
      saveMemoryNote: '保存',
      savingMemoryNote: '正在保存…',
    },
    stats: {
      title: '统计',
      totalCards: '总卡片数',
      studied: '已学习',
      due: '待复习',
      new: '新卡',
      retention: '保持率',
      loading: '加载统计中...',
      studyHeatmap: '学习热力图',
      achievements: '成就',
      streakDays: '连续天数',
      totalLearned: '总学习量',
      studyDays: '学习天数',
      duration: '学习时长',
      today: '今天',
      less: '较少',
      more: '较多',
      noData: '还没有学习数据，先开始学习吧。',
    },
    auth: {
      signIn: '登录',
      signUp: '注册',
      email: '邮箱',
      password: '密码',
      name: '姓名（可选）',
      signOut: '退出登录',
    },
    feedback: {
      title: '反馈',
      submit: '提交',
      close: '关闭',
      typeLabel: '反馈类型',
      typeBug: '问题反馈',
      typeFeature: '功能建议',
      typeSuggestion: '改进建议',
      typeOther: '其他',
      defaultTitle: '用户反馈',
      titleLabel: '标题',
      contentLabel: '反馈内容',
      titlePlaceholder: '标题',
      contentPlaceholder: '请描述遇到的问题或建议',
      submitting: '提交中...',
      attachLogs: '附加最近 10 分钟日志（{count} 行）',
      attachImages: '选择图片',
      attachVideo: '选择视频',
      pickingImages: '正在选择图片…',
      pickingVideo: '正在选择视频…',
      selectedImageSummary: '{count} 张图片 · {size} / 8 MB 总计',
      selectedVideoSummary: '视频 · {size} / 16 MB',
      removeAttachment: '移除',
      attachmentLimit: '最多 10 张图片（总计 8 MB），或 1 个视频（16 MB）。',
      attachmentTooMany: '最多选择 10 张图片。',
      attachmentImagesTooLarge: '所选图片总计超过 8 MB，请移除部分图片后重试。',
      attachmentVideoTooLarge: '请选择一个不超过 16 MB 的视频。',
      attachmentModeConflict: '图片和视频不能同时提交，请先移除当前附件再切换。',
      attachmentUnavailable: '无法读取此文件，请重新选择。',
      attachmentUnsupported: '暂不支持此文件格式，请重新选择。',
      attachmentSaved: '反馈和附件已保存，通知邮件暂未发出。',
      logsAttached: '将附加最近日志（{count} 行）',
      exportLogs: '将完整日志保存为 TXT',
      exportingLogs: '正在保存日志…',
      logsExported: '日志已保存',
    },
  },
} as const;

export function getTranslation(
  locale: Locale,
  key: string,
  params?: Record<string, string | number>
): string {
  const keys = key.split('.');
  let value: unknown = translations[locale];

  for (const currentKey of keys) {
    value = (value as Record<string, unknown> | undefined)?.[currentKey];
  }

  if (typeof value !== 'string') {
    return key;
  }

  if (!params) {
    return value;
  }

  return value.replace(/\{(\w+)\}/g, (_, paramKey) => String(params[paramKey] ?? `{${paramKey}}`));
}
