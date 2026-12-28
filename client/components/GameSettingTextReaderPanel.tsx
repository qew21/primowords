import { ArchiveThumbnail } from './ArchiveThumbnail';
import { SavedVoiceAudioButton } from './SavedVoiceAudioButton';
import { gameSettingLabels } from './game-labels';
import archiveIndex from '../lib/archive-links.json';
import { useArchivePosition } from '../hooks/useArchivePosition';
import { actionFailure } from '../lib/action-message';
import { recordAppLog } from '../lib/app-logger';
import { useAppPreferences } from '../lib/app-preferences';
import { ReaderControlIcon } from './ReaderControlIcon';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DisclosureChevron } from './DisclosureChevron';
import { SelectionSheet, SelectionOption } from './SelectionSheet';
import { ContentSearchText } from './ContentSearchText';
import { SentenceWordPanel } from './SentenceWordPanel';
import { gameTextFragments, gameTextParagraphs, gameTextSource, resolveGameTextFragment, type GameTextFragment, type GameTextParagraph } from '../../shared/game-text-fragments';
import { savedSentenceSourceKey, type GameTextSentenceSource } from '../../shared/saved-sentences';
import { contentSearchRange, contentSearchSnippet } from '../lib/game-content-search';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { readLocalGameSettingText } from '../lib/quest-content-store';
import type { GameSettingReaderCategoryCode, GameSettingTextLanguage, GameSettingText, LocalGameSettingText } from '../types/genshin';
import { borderRadius, layoutSpacing, shadows, spacing, surfaceRadius, typography, type ThemePalette } from '../theme';
import { useAppTheme, useThemeStyles } from './AppThemeProvider';

const englishReaderOptions: Array<{ code: GameSettingTextLanguage; label: string }> = [
  { code: 'EN', label: 'English' },
  { code: 'CHS', label: '简体中文' },
];
const japaneseReaderOptions: Array<{ code: GameSettingTextLanguage; label: string }> = [
  { code: 'JP', label: '日本語' },
  { code: 'CHS', label: '简体中文' },
];

type ReaderLanguage = GameSettingTextLanguage | 'BOTH';

function preferredReaderLanguage(language: 'en' | 'zh' | 'both' | 'ja', japaneseEnabled: boolean): ReaderLanguage {
  if (language === 'zh') return 'CHS';
  if (language === 'both') return 'BOTH';
  return language === 'ja' && japaneseEnabled ? 'JP' : 'EN';
}

function readerLanguageLabel(language: ReaderLanguage, japaneseEnabled: boolean) {
  if (language === 'KR') return '한국어';
  if (language === 'BOTH') return japaneseEnabled ? '日中对照' : '中英对照';
  return [...englishReaderOptions, ...japaneseReaderOptions].find((option) => option.code === language)?.label ?? language;
}

const readerCopy = {
  books: { label: '图书', labelEn: 'BOOK', missing: '这本图书', reading: '正在读取本地图书正文…' },
  documents: { label: '文书', labelEn: 'DOCUMENT', missing: '这份文书', reading: '正在读取本地文书正文…' },
  sceneTexts: { label: '场景文本', labelEn: 'SCENE TEXT', missing: '这段场景文本', reading: '正在读取本地场景文本…' },
};

export function GameSettingTextReaderPanel({
  header,
  entryId,
  category,
  language,
  onLanguageChange,
  searchQuery = '',
  japaneseEnabled,
  initialSelection,
  backLabel,
  onBack,
}: {
  header: React.ReactElement;
  entryId: string;
  category: GameSettingReaderCategoryCode;
  language: 'en' | 'zh' | 'both' | 'ja';
  onLanguageChange: (language: 'en' | 'zh' | 'both' | 'ja') => void;
  searchQuery?: string;
  japaneseEnabled: boolean;
  initialSelection?: GameTextSentenceSource;
  backLabel?: string;
  onBack: () => boolean;
}) {
  const styles = useThemeStyles(createStyles);
  const { colors } = useAppTheme();
  const contentKey = `${category}:${entryId}`;
  const [loaded, setLoaded] = useState<{ key: string; value: LocalGameSettingText | null; error: string | null } | null>(null);
  const settingText = loaded?.key === contentKey ? loaded.value : null;
  const error = loaded?.key === contentKey ? loaded.error : null;
  const loading = loaded?.key !== contentKey;
  const english = useAppPreferences().locale === 'en';
  const [override,setOverride]=useState<ReaderLanguage|null>(null);
  const [retry,setRetry]=useState(0);
  const [audioError, setAudioError] = useState<{ key: string; hint: string } | null>(null);
  const selectedLanguage = override ?? preferredReaderLanguage(language, japaneseEnabled);
  const label=gameSettingLabels.zh[category];
  const copy = category==='books'||category==='documents'||category==='sceneTexts'? readerCopy[category] : {label,labelEn:gameSettingLabels.en[category],missing:label,reading:'正在读取'+label+'…'};
  const [languagePickerVisible, setLanguagePickerVisible] = useState(false);
  const [wordSelection, setWordSelection] = useState<{ key: string; paragraph: GameTextParagraph; fragment: GameTextFragment } | null>(null);
  const [paragraphPicker, setParagraphPicker] = useState<{ key: string; paragraph: GameTextParagraph } | null>(null);
  const scrollRef = useRef<ScrollView>(null);
  const contentRef = useRef<View>(null);
  const matchRef = useRef<View>(null);
  const scrolledMatch = useRef('');
  const matchKey = `${entryId}:${selectedLanguage}:${initialSelection ? savedSentenceSourceKey(initialSelection) : searchQuery}`;
  const position=useArchivePosition(scrollRef,settingText && !initialSelection && !searchQuery ? contentKey+':'+selectedLanguage : null);
  const scrollToMatch = useCallback(() => {
    if ((!searchQuery && !initialSelection) || scrolledMatch.current === matchKey) return;
    requestAnimationFrame(() => {
      if (!matchRef.current || !contentRef.current) return;
      matchRef.current.measureLayout(contentRef.current, (_x, y) => {
        scrollRef.current?.scrollTo({ y: Math.max(0, y - 24), animated: false });
        scrolledMatch.current = matchKey;
      }, () => undefined);
    });
  }, [initialSelection, matchKey, searchQuery]);
  const chooseLanguage = (next: ReaderLanguage) => {
    setWordSelection(null);
    setParagraphPicker(null);
    setOverride(next);
    if(next!=='KR' && (next!=='JP'||japaneseEnabled)) onLanguageChange(next === 'BOTH' ? 'both' : next === 'CHS' ? 'zh' : next === 'JP' ? 'ja' : 'en');
    setLanguagePickerVisible(false);
  };

  useEffect(() => {
    let active = true;
    void readLocalGameSettingText(entryId, category).then((result) => {
      if (!active) return;
      if (!result) recordAppLog('warn', ['[archive] entry missing', contentKey]);
      setLoaded({ key: contentKey, value: result, error: result ? null : english
        ? 'This entry is unavailable. Update game content and try again.'
        : `本机暂未收录${copy.missing}，请更新游戏内容后重试。` });
    }).catch((caught) => {
      if (active) setLoaded({ key: contentKey, value: null, error: actionFailure(caught, english
        ? 'Try again or update the game content.' : '请重试，若仍无法打开，请更新游戏内容。') });
    });
    return () => { active = false; };
  }, [category, contentKey, entryId, copy.missing, english, retry]);

  const textsByLanguage = useMemo(() => new Map(settingText?.texts.map((item) => [item.language, item]) ?? []), [settingText]);
  const savedTarget = useMemo(() => {
    if (!initialSelection || !settingText) return null;
    try {
      if (initialSelection.entryId !== entryId || initialSelection.category !== category) throw new Error('收藏来源与当前条目不一致，请返回收藏列表重新打开。');
      const original = settingText.texts.find((item) => item.language === 'EN');
      if (!original) throw new Error('收藏片段的英文正文未收录，请更新内容后重试。');
      return { value: resolveGameTextFragment(original.content, initialSelection) };
    } catch (cause) { return { value: null, cause }; }
  }, [category, entryId, initialSelection, settingText]);
  useEffect(() => {
    if (savedTarget?.value === null) recordAppLog('warn', ['[archive] locate saved passage', savedTarget.cause]);
  }, [savedTarget]);
  const primaryLanguage: GameSettingTextLanguage = japaneseEnabled ? 'JP' : 'EN';
  const languageOptions = [...englishReaderOptions,japaneseReaderOptions[0],{code:'KR' as const,label:'한국어'}].filter(x=>textsByLanguage.has(x.code));
  const selectedText = selectedLanguage === 'BOTH' ? null : textsByLanguage.get(selectedLanguage);
  const canReadBilingually = textsByLanguage.has('CHS') && textsByLanguage.has(primaryLanguage);
  const bilingualTexts = selectedLanguage === 'BOTH'
    ? canReadBilingually ? [textsByLanguage.get(primaryLanguage), textsByLanguage.get('CHS')].filter((item): item is GameSettingText => Boolean(item)) : []
    : [];
  const dualLabel = english ? (japaneseEnabled ? 'JP + ZH' : 'EN + ZH') : (japaneseEnabled ? '日中对照' : '中英对照');
  const selectedLanguageName = selectedLanguage === 'BOTH' ? dualLabel : readerLanguageLabel(selectedLanguage, japaneseEnabled);
  const currentTitle = selectedText?.title || (selectedLanguage === 'JP' ? settingText?.entry.ja : selectedLanguage === 'CHS' ? settingText?.entry.zh : settingText?.entry.en) || settingText?.entry.en || settingText?.entry.zh || '';
  const alternateTitle = selectedLanguage === 'BOTH' ? undefined : selectedLanguage === 'CHS' ? (japaneseEnabled ? settingText?.entry.ja : settingText?.entry.en) : settingText?.entry.zh;
  const voices=(archiveIndex.audio as Record<string,Record<string,number>>)[entryId];
  const itemNoun = copy.missing;
  const visibleTexts = selectedText ? [selectedText] : bilingualTexts;
  const matchedText = searchQuery ? visibleTexts.find((item) => contentSearchRange(item.content, searchQuery)) : undefined;
  const hiddenMatch = searchQuery && !matchedText ? settingText?.texts.find((item) => (item.language==='EN'||item.language==='CHS') && contentSearchRange(item.content, searchQuery)) : undefined;
  const openParagraph = (paragraph: GameTextParagraph) => {
    const fragments = gameTextFragments(paragraph.text);
    if (fragments.length > 1) setParagraphPicker({ key: contentKey, paragraph });
    else if (fragments[0]) setWordSelection({ key: contentKey, paragraph, fragment: fragments[0] });
  };
  const renderParagraph = (paragraph: GameTextParagraph, textLanguage: GameSettingTextLanguage, displayText = paragraph.text, fragment?: GameTextFragment) => {
    const canSelectWords = textLanguage === 'EN' && /[A-Za-z]/.test(paragraph.text);
    const target = savedTarget?.value;
    const highlight = textLanguage === 'EN' && target && paragraph.index === target.paragraph.index ? target.text : searchQuery;
    const text = <ContentSearchText text={displayText} query={highlight} style={styles.bodyText} selectable={!canSelectWords} />;
    const open = () => fragment ? setWordSelection({ key: contentKey, paragraph, fragment }) : openParagraph(paragraph);
    return canSelectWords ? <Pressable
      accessibilityHint={english ? 'Long press to look up words or save this passage' : '长按选择英文单词，查看释义或收藏'}
      accessibilityActions={[{ name: 'longpress', label: english ? 'Look up words or save a passage' : '选词与收藏' }]}
      onAccessibilityAction={({ nativeEvent }) => { if (nativeEvent.actionName === 'longpress') open(); }}
      delayLongPress={350}
      onLongPress={open}
    >{text}</Pressable> : text;
  };
  // The search preview is shortened for display. Word lookup uses its complete
  // source paragraph, without inventing a translation or a quest association.
  const hiddenParagraph = hiddenMatch ? gameTextParagraphs(hiddenMatch.content).find((item) => contentSearchRange(item.text, searchQuery)) : undefined;
  const renderBody = (item: GameSettingText) => {
    const paragraphs = gameTextParagraphs(item.content);
    const matchIndex = item.language === 'EN' && savedTarget?.value ? savedTarget.value.paragraph.index : item === matchedText ? paragraphs.findIndex((paragraph) => contentSearchRange(paragraph.text, searchQuery)) : -1;
    return <View style={styles.textCard}>{paragraphs.map((paragraph) => {
      const target = savedTarget?.value;
      if (item.language === 'EN' && target && initialSelection && paragraph.index === target.paragraph.index) {
        // Give the exact saved range its own measured anchor, so a sentence
        // near the end of a long paragraph is visible when returning to it.
        const before = paragraph.text.slice(0, initialSelection.start);
        const after = paragraph.text.slice(initialSelection.end);
        const fragment = { text: target.text, start: initialSelection.start, end: initialSelection.end };
        return <View key={paragraph.index} style={styles.targetParagraph}>
          {before.trim() ? renderParagraph(paragraph, item.language, before) : null}
          <View ref={matchRef} collapsable={false} onLayout={scrollToMatch}>{renderParagraph(paragraph, item.language, target.text, fragment)}</View>
          {after.trim() ? renderParagraph(paragraph, item.language, after) : null}
        </View>;
      }
      const dialogId=voices?.[item.language+':'+paragraph.index];
      const audioKey = `${contentKey}:${item.language}:${paragraph.index}`;
      return <View key={paragraph.index} ref={paragraph.index === matchIndex ? matchRef : undefined} collapsable={false} onLayout={paragraph.index === matchIndex ? scrollToMatch : undefined}>
        {renderParagraph(paragraph, item.language)}
        {dialogId ? <View style={{flexDirection:'row',alignItems:'center',gap:spacing.sm}}>
          <SavedVoiceAudioButton locale={english?'en':'zh'} dialogue={{id:dialogId,language:item.language==='JP'?'ja-JP':'en-US'}}
            onErrorChange={hint => setAudioError(hint ? { key: audioKey, hint } : null)} />
          {audioError?.key === audioKey
            ? <Text accessibilityLiveRegion="polite" style={[styles.meta, { flex: 1 }]}>{audioError.hint}</Text>
            : <Text style={styles.meta}>{english?'Matching dialogue audio':'同句配音'}</Text>}
        </View>:null}
      </View>;
    })}</View>;
  };
  const selectedSource = wordSelection?.key === contentKey ? gameTextSource(category, entryId, wordSelection.paragraph, wordSelection.fragment) : null;
  const selectionSource = selectedSource && initialSelection && selectedSource.paragraphHash === initialSelection.paragraphHash && selectedSource.start === initialSelection.start && selectedSource.end === initialSelection.end && selectedSource.textHash === initialSelection.textHash ? initialSelection : selectedSource;

  return <><View style={styles.readerRoot}>
    {header}
    <View style={[styles.bookHeader, styles.stickyBookHeader]}>
      <TouchableOpacity accessibilityRole="button" accessibilityLabel={backLabel ?? (english ? 'Back to list' : `返回${copy.label}列表`)} onPress={onBack} style={styles.backButton}>
        <ReaderControlIcon kind="back" size={22} color={colors.foreground} />
      </TouchableOpacity>
      <View style={styles.titleBlock}>
        <Text style={styles.eyebrow}>{english ? copy.labelEn : `${copy.label}正文 · ${copy.labelEn}`}</Text>
        <Text numberOfLines={2} style={styles.title}>{selectedLanguage === 'BOTH' ? (japaneseEnabled ? settingText?.entry.ja : settingText?.entry.en) : currentTitle || settingText?.entry.en || settingText?.entry.zh || `正在读取${copy.label}…`}</Text>
        {alternateTitle && alternateTitle !== currentTitle ? <Text numberOfLines={2} style={styles.subtitle}>{alternateTitle}</Text> : null}
        {settingText?.entry.meta ? <Text style={styles.meta}>{japaneseEnabled && settingText.entry.metaJa ? settingText.entry.metaJa : settingText.entry.meta}</Text> : null}
      </View>
      <ArchiveThumbnail id={entryId} size={56} />
    </View>
    <ScrollView ref={scrollRef} style={styles.readerScroll} onContentSizeChange={(_,height)=>{scrollToMatch();position.onSize(height);}} onLayout={e=>position.onViewport(e.nativeEvent.layout.height)} onScroll={position.onScroll} scrollEventThrottle={160} showsVerticalScrollIndicator={false}><View key={`${contentKey}:${selectedLanguage}:${loading}`} ref={contentRef} collapsable={false} style={styles.content}>

    {loading ? <View style={styles.message}><ActivityIndicator color={colors.primary} /><Text style={styles.messageText}>{english ? 'Loading text…' : copy.reading}</Text></View> : null}
    {!loading && error ? <View style={styles.message}>
      <Text style={styles.errorTitle}>{english ? 'Text unavailable' : '正文暂不可用'}</Text>
      <Text style={styles.messageText}>{error}</Text>
      <TouchableOpacity accessibilityRole="button" style={[styles.languageButton, { minHeight: 44 }]} onPress={() => { setLoaded(null); setRetry(n => n + 1); }}>
        <Text style={styles.languageButtonText}>{english ? 'Retry' : '重试'}</Text>
      </TouchableOpacity>
    </View> : null}
    {!loading && !error && settingText && !settingText.texts.length ? (
      <View style={styles.message}>
        <Text style={styles.errorTitle}>{english ? 'Text not included' : '正文暂未收录'}</Text>
        <Text style={styles.messageText}>{english ? 'Only the catalog entry is available. Update game content and try again.' : `本地游戏数据只包含${copy.missing}的目录信息，没有可用的正文文件。更新游戏数据资源后可以重试。`}</Text>
      </View>
    ) : null}
    {!loading && !error && settingText?.texts.length ? <>
      <View style={styles.readerToolbar}>
        <Text style={styles.readerLabel}>{english ? 'Reading language' : '阅读语言'}</Text>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel={english ? `Reading language, ${selectedLanguageName}` : `选择阅读语言，当前${selectedLanguageName}`} onPress={() => setLanguagePickerVisible(true)} style={styles.languageButton}>
          <Text style={styles.languageButtonText}>{selectedLanguageName}</Text>
          <DisclosureChevron color={colors.primaryDark} />
        </TouchableOpacity>
      </View>
      {visibleTexts.some((item) => item.language === 'EN') || hiddenMatch?.language === 'EN' ? <Text style={styles.wordSelectionHint}>{english ? 'Long press a paragraph to look up words or save a passage. For longer paragraphs, choose a sentence.' : '长按英文段落，可选词或收藏片段；长段落可按句选择'}</Text> : null}
      {savedTarget?.value === null ? <View style={styles.searchContext}><Text style={styles.messageText}>{english
        ? 'Could not find the saved passage. Check the text and save the passage again.'
        : '未能定位收藏片段，请核对原文后重新收藏。'}</Text></View> : null}

      {hiddenMatch ? <View ref={matchRef} collapsable={false} onLayout={scrollToMatch} style={styles.searchContext}>
        <Text style={styles.readerLabel}>{english ? `Match in ${hiddenMatch.language === 'CHS' ? 'Chinese' : 'English'}` : `命中位于${hiddenMatch.language === 'CHS' ? '简体中文' : 'English'}正文`}</Text>
        {hiddenParagraph ? renderParagraph(hiddenParagraph, hiddenMatch.language, contentSearchSnippet(hiddenMatch.content, searchQuery)) : <ContentSearchText text={contentSearchSnippet(hiddenMatch.content, searchQuery)} query={searchQuery} style={styles.bodyText} />}
        <TouchableOpacity accessibilityRole="button" onPress={() => chooseLanguage(hiddenMatch.language)}><Text style={styles.languageButtonText}>{english ? 'Read matching text' : '阅读命中语言'}</Text></TouchableOpacity>
      </View> : null}

      {selectedLanguage === 'BOTH' && !canReadBilingually ? (
        <View style={styles.message}><Text style={styles.errorTitle}>{english ? 'Bilingual text unavailable' : '双语正文未收录完整'}</Text><Text style={styles.messageText}>{english ? 'Choose one of the available languages.' : `${itemNoun}没有同时收录${japaneseEnabled ? '日文' : '英文'}和简体中文，请改选单一语言。`}</Text></View>
      ) : null}
      {selectedLanguage !== 'BOTH' && !selectedText ? (
        <View style={styles.message}>
          <Text style={styles.errorTitle}>{english ? `${selectedLanguageName} unavailable` : `${selectedLanguageName}正文未收录`}</Text>
          <Text style={styles.messageText}>{english ? 'Choose another reading language.' : `${itemNoun}没有${selectedLanguageName}正文。请打开阅读语言菜单，选择已收录的语言。`}</Text>
        </View>
      ) : null}
      {selectedText ? renderBody(selectedText) : null}
      {selectedLanguage === 'BOTH' ? bilingualTexts.map((item) => (
        <View key={item.language} style={styles.bilingualBlock}>
          <Text style={styles.localizedTitle}>{item.title || (item.language === 'CHS' ? settingText.entry.zh : item.language === 'JP' ? settingText.entry.ja : settingText.entry.en)}</Text>
          {renderBody(item)}
        </View>
      )) : null}
    </> : null}

    <Modal transparent visible={languagePickerVisible} animationType="slide" onRequestClose={() => setLanguagePickerVisible(false)}>
      <SelectionSheet title={english ? 'Reading language' : '阅读语言'} onClose={() => setLanguagePickerVisible(false)}>
        <SelectionOption
          title={dualLabel}
          detail={canReadBilingually ? (japaneseEnabled ? '日本語 · 简体中文' : 'English · 简体中文') : english ? 'Bilingual text unavailable' : `${copy.label}的双语正文未收录完整`}
          selected={selectedLanguage === 'BOTH'}
          onPress={() => chooseLanguage('BOTH')}
        />
        {languageOptions.map((option) => <SelectionOption key={option.code} title={option.label} detail={option.code} selected={selectedLanguage === option.code} onPress={() => chooseLanguage(option.code)} />)}
      </SelectionSheet>
    </Modal>
  </View></ScrollView>
  </View>
    <Modal visible={paragraphPicker?.key === contentKey} transparent animationType="slide" onRequestClose={() => setParagraphPicker(null)}>
      <SelectionSheet title={english ? 'Choose a sentence' : '选择要选词或收藏的句子'} onClose={() => setParagraphPicker(null)}>
        {paragraphPicker?.key === contentKey ? gameTextFragments(paragraphPicker.paragraph.text).map((fragment, index) => <TouchableOpacity key={`${fragment.start}:${fragment.end}`} accessibilityRole="button" onPress={() => {
          setWordSelection({ key: contentKey, paragraph: paragraphPicker.paragraph, fragment });
          setParagraphPicker(null);
        }} style={styles.fragmentChoice}><Text style={styles.readerLabel}>{english ? `Sentence ${index + 1}` : `第 ${index + 1} 句`}</Text><Text style={styles.bodyText}>{fragment.text}</Text></TouchableOpacity>) : null}
      </SelectionSheet>
    </Modal>
    {wordSelection?.key === contentKey ? <SentenceWordPanel
      title={english ? 'Lookup' : `${copy.label}选词`}
      sentence={{ en: wordSelection.fragment.text, zh: '', savedSource: selectionSource }}
      onClose={() => setWordSelection(null)}
    /> : null}
  </>;
}

const createStyles = (colors: ThemePalette) => StyleSheet.create({
  readerRoot: { flex: 1 },
  readerScroll: { flex: 1 },
  content: { padding: spacing.md, paddingBottom: spacing.xl, gap: layoutSpacing.card },
  bookHeader: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md, padding: spacing.lg, borderRadius: surfaceRadius.emphasis, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, ...shadows.sm },
  stickyBookHeader: { marginHorizontal: spacing.md, marginTop: spacing.md },
  backButton: { width: 38, height: 38, alignItems: 'center', justifyContent: 'center', borderRadius: borderRadius.full, backgroundColor: colors.muted },
  titleBlock: { flex: 1, gap: spacing.xs },
  eyebrow: { color: colors.primaryDark, fontSize: 10, fontWeight: typography.weights.bold, letterSpacing: 0.8 },
  title: { color: colors.foreground, fontSize: typography.sizes.lg, lineHeight: 26, fontWeight: typography.weights.bold },
  subtitle: { color: colors.mutedForeground, fontSize: typography.sizes.sm, lineHeight: 21 },
  meta: { color: colors.primaryDark, fontSize: typography.sizes.xs },
  message: { minHeight: 180, alignItems: 'center', justifyContent: 'center', gap: spacing.md, padding: spacing.xl, borderRadius: surfaceRadius.card, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  messageText: { color: colors.mutedForeground, fontSize: typography.sizes.sm, lineHeight: 22, textAlign: 'center' },
  errorTitle: { color: colors.foreground, fontSize: typography.sizes.base, fontWeight: typography.weights.bold, textAlign: 'center' },
  readerToolbar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: spacing.xs },
  readerLabel: { color: colors.mutedForeground, fontSize: typography.sizes.sm, fontWeight: typography.weights.semibold },
  wordSelectionHint: { color: colors.mutedForeground, fontSize: typography.sizes.xs, lineHeight: 19, paddingHorizontal: spacing.xs },
  fragmentChoice: { padding: spacing.md, gap: spacing.sm, borderRadius: borderRadius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background },
  searchContext: { padding: spacing.lg, gap: spacing.sm, borderRadius: surfaceRadius.card, backgroundColor: colors.primarySoft, borderWidth: 1, borderColor: colors.border },
  languageButton: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderRadius: borderRadius.full, backgroundColor: colors.primarySoft },
  languageButtonText: { color: colors.primaryDark, fontSize: typography.sizes.sm, fontWeight: typography.weights.semibold },
  localizedTitle: { color: colors.foreground, fontSize: typography.sizes.base, lineHeight: 24, fontWeight: typography.weights.bold, paddingHorizontal: spacing.xs },
  bilingualBlock: { gap: layoutSpacing.card },
  textCard: { padding: spacing.lg, gap: spacing.md, borderRadius: surfaceRadius.card, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  targetParagraph: { gap: spacing.sm },
  bodyText: { color: colors.foreground, fontSize: typography.sizes.base, lineHeight: 27 },
});
