import type { SavedSentenceSource } from '../../shared/saved-sentences';
import type { AppLocale } from '../../shared/preferences';
import type { QuestLocalizedText } from '../types/genshin';
import { readLocalQuestDetail, readLocalGameSettingText } from './quest-content-store';
import { resolveGameTextFragment } from '../../shared/game-text-fragments';
import { readLocalCharacterVoice } from './character-voice-store';
import { readLocalBattleVoice } from './battle-voice-store';
import { getQuestDialogId } from './quest-reader';
import { formatQuestDisplayText, stripLocalizedQuestRuby, stripQuestRuby } from './quest-text-format';

export type SavedSentenceContent = {
  en: string;
  zh: string;
  title: string;
  speaker?: string;
  quest?: { version: string; title: QuestLocalizedText; seriesTitle?: QuestLocalizedText };
  dialogId?: number | null;
  voiceAudioAvailable?: boolean;
};

export async function resolveSavedSentenceContent(source: SavedSentenceSource, locale: AppLocale = 'zh'): Promise<SavedSentenceContent | null> {
  if (source.kind === 'gameText') {
    const content = await readLocalGameSettingText(source.entryId, source.category);
    if (!content) throw new Error('本地未找到收藏片段的来源条目，请更新内容后重试。');
    const english = content.texts.find((item) => item.language === 'EN');
    if (!english) throw new Error('收藏片段的英文正文未收录，请更新内容后重试。');
    const fragment = resolveGameTextFragment(english.content, source);
    return { en: stripQuestRuby(fragment.text), zh: '', title: stripQuestRuby(locale === 'zh' ? content.entry.zh || content.entry.en : content.entry.en || content.entry.zh) };
  }
  if (source.kind === 'quest') {
    const detail = await readLocalQuestDetail(source.questId);
    if (!detail) return null;
    const quest = {
      version: detail.version,
      title: stripLocalizedQuestRuby(detail.title),
      seriesTitle: detail.seriesTitle && stripLocalizedQuestRuby(detail.seriesTitle),
    };
    const title = locale === 'zh' ? quest.title.zh || quest.title.en : quest.title.en || quest.title.zh;
    if (source.section === 'dialogue') {
      const line = detail.dialogue.find((item) => String(item.id) === source.itemId);
      if (!line) return null;
      return {
        en: formatQuestDisplayText(line.text.en, 'en'),
        zh: formatQuestDisplayText(line.text.zh, 'zh'),
        title,
        quest,
        speaker: (() => {
          const english = line.role.en || line.fallbackRole || line.role.zh;
          const chinese = line.role.zh || line.role.en || line.fallbackRole;
          const isPlaceholder = (value: string) => !value || /^TALK_ROLE_/i.test(value);
          const visibleEnglish = isPlaceholder(english) ? '' : english.trim();
          const visibleChinese = isPlaceholder(chinese) ? '' : chinese.trim();
          if (locale === 'zh') {
            if (visibleChinese && visibleEnglish && visibleChinese !== visibleEnglish) return `${visibleChinese}（${visibleEnglish}）`;
            return visibleChinese || '说话人未标注';
          }
          return visibleEnglish || visibleChinese || 'Speaker not identified';
        })(),
        dialogId: getQuestDialogId(line),
      };
    }
    const step = detail.steps.find((item) => String(item.id) === source.itemId);
    if (!step) return null;
    return {
      en: formatQuestDisplayText(step.text.en, 'en'),
      zh: formatQuestDisplayText(step.text.zh, 'zh'),
      title,
      quest,
    };
  }

  const character = source.kind === 'battleVoice'
    ? await readLocalBattleVoice(source.characterId)
    : await readLocalCharacterVoice(source.characterId);
  const line = character?.lines.find((item) => item.id === source.lineId);
  if (!character || !line) return null;
  return stripLocalizedQuestRuby({
    en: line.en,
    zh: line.zh,
    title: locale === 'zh' ? character.name.zh || character.name.en || '' : character.name.en || character.name.zh || '',
    voiceAudioAvailable: Boolean(line.audio),
  });
}
