import type { SavedSentenceSource } from '../../shared/saved-sentences';
import type { AppLocale } from '../../shared/preferences';
import type { QuestLocalizedText } from '../types/genshin';
import { readLocalQuestDetail, readLocalGameSettingText } from './quest-content-store';
import { resolveGameTextFragment } from '../../shared/game-text-fragments';
import { readLocalCharacterVoice } from './character-voice-store';
import { readLocalBattleVoice } from './battle-voice-store';
import { getQuestDialogId } from './quest-reader';
import { bundledVoiceAudioIds, loadKoreanReaderScope } from './reader-locales';
import { publicClientConfig } from './public-client-config';
import { DEFAULT_SENTENCE_PRESENTATION, sentenceVoiceLanguage, type SentencePresentation } from './sentence-presentation';
import { formatQuestDisplayText, stripLocalizedQuestRuby, stripQuestRuby } from './quest-text-format';

export type SavedSentenceContent = {
  en: string;
  zh: string;
  ja?: string;
  ko?: string;
  title: string;
  speaker?: string;
  quest?: { version: string; title: QuestLocalizedText; seriesTitle?: QuestLocalizedText };
  dialogId?: number | null;
  voiceAudioAvailable?: boolean;
};

export async function resolveSavedSentenceContent(
  source: SavedSentenceSource,
  locale: AppLocale = 'zh',
  presentation: SentencePresentation = DEFAULT_SENTENCE_PRESENTATION,
): Promise<SavedSentenceContent | null> {
  const language = sentenceVoiceLanguage(presentation);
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
    const korean = language === 'ko-KR' ? await loadKoreanReaderScope('quest', String(source.questId)) : null;
    if (typeof korean?.[0] === 'string') throw new Error('韩文任务文本格式无效。');
    const quest = {
      version: detail.version,
      title: stripLocalizedQuestRuby({ ...detail.title, ...(korean?.[0] && { ko: korean[0][0] }) }),
      seriesTitle: detail.seriesTitle && stripLocalizedQuestRuby(detail.seriesTitle),
    };
    const preferredTitle = language === 'ja-JP' ? quest.title.ja : language === 'ko-KR' ? quest.title.ko : null;
    const title = preferredTitle || (locale === 'zh' ? quest.title.zh || quest.title.en : quest.title.en || quest.title.zh);
    if (source.section === 'dialogue') {
      const line = detail.dialogue.find((item) => String(item.id) === source.itemId);
      if (!line) return null;
      return {
        en: formatQuestDisplayText(line.text.en, 'en'),
        zh: formatQuestDisplayText(line.text.zh, 'zh'),
        ja: line.text.ja && formatQuestDisplayText(line.text.ja, 'ja'),
        ko: formatQuestDisplayText(korean?.[1][source.itemId]?.[0] ?? '', 'ko'),
        title,
        quest,
        speaker: (() => {
          const english = line.role.en || line.fallbackRole || line.role.zh;
          const chinese = line.role.zh || line.role.en || line.fallbackRole;
          const isPlaceholder = (value?: string) => !value?.trim() || /^TALK_ROLE_/i.test(value.trim());
          if (language === 'ja-JP' || language === 'ko-KR') {
            const localized = language === 'ja-JP' ? line.role.ja : korean?.[1][source.itemId]?.[1];
            if (localized && !isPlaceholder(localized)) return stripQuestRuby(localized.trim());
            return line.role.zh?.trim() || '说话人未标注';
          }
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
      ja: step.text.ja && formatQuestDisplayText(step.text.ja, 'ja'),
      ko: formatQuestDisplayText(korean?.[0]?.[2][source.itemId] ?? '', 'ko'),
      title,
      quest,
    };
  }

  const character = source.kind === 'battleVoice'
    ? await readLocalBattleVoice(source.characterId)
    : await readLocalCharacterVoice(source.characterId);
  const line = character?.lines.find((item) => item.id === source.lineId);
  if (!character || !line) return null;
  const kind = source.kind === 'battleVoice' ? 'battle' : 'character';
  const korean = language === 'ko-KR' ? await loadKoreanReaderScope(kind, source.characterId) : null;
  const koreanName = korean?.[0];
  if (korean && typeof koreanName !== 'string') throw new Error('韩文角色文本格式无效。');
  const voiceAudioAvailable = (!publicClientConfig.localMode || Boolean(publicClientConfig.gameVoiceOrigin))
    && (await bundledVoiceAudioIds(kind, language)).has(source.lineId);
  const preferredTitle = language === 'ja-JP' ? character.name.ja : typeof koreanName === 'string' ? koreanName : null;
  const koreanText = korean?.[1][source.lineId]?.[0];
  return stripLocalizedQuestRuby({
    en: line.en,
    ja: line.ja,
    ko: koreanText && formatQuestDisplayText(koreanText, 'ko'),
    zh: line.zh,
    title: stripQuestRuby(preferredTitle || (locale === 'zh' ? character.name.zh || character.name.en || '' : character.name.en || character.name.zh || '')),
    voiceAudioAvailable,
  });
}
