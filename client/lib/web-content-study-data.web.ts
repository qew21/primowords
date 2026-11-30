import type { PhraseCatalogData } from './phrase-catalog-core';
import { initializeCharacterVoiceCatalog } from './character-voice-store';
import { STUDY_DEFINITIONS_REVISION, STUDY_MNEMONICS_REVISION, STUDY_VOCABULARY_COUNT, STUDY_VOCABULARY_REVISION } from './study-vocabulary-revision.generated';
import { webContentUrl } from './web-content-url.web';
import { publicClientConfig } from './public-client-config';
import { deleteWebStudyDataCache, readWebStudyDataCache, writeWebStudyDataCache } from './web-study-data-cache';

type QuestDictionary = {
  schemaVersion: number;
  source?: string;
  entries: Record<string, string[]>;
  studyVocabulary?: { schemaVersion: number; count: number; sourceRevision: string };
};
type PhraseDictionary = PhraseCatalogData['dictionary'];
type DefinitionFallbacks = { schemaVersion: number; definitions: Record<string, string>; wordsWithoutDefinition: string[] };
type RetiredVocabulary = { schemaVersion: number; words: string[] };
type WordKnowledgeDictionary = Record<string, {
  learningNotes?: string[];
  exampleEn?: string;
  exampleZh?: string;
  frequency?: { cocaRank: number | null; bncRank: number | null; dictionaryEntry: boolean };
}>;
type VocabularyOverrides = {
  schemaVersion: number;
  entries: Record<string, {
    reason: 'new-coverage' | 'voiced-upgrade' | 'generated';
    exampleEn: string;
    exampleZh: string;
    questId: number;
    version: string;
    questTitle: string;
    itemId: string;
    dialogId: string;
    speakerNameZh?: string | null;
    audioAvailableEnUS: boolean;
    audioAvailableJaJP: boolean;
    canOpenQuest?: boolean;
  }>;
};
type PhraseBrowseExamples = PhraseCatalogData['phraseBrowse'];
type GeneratedExamples = {
  schemaVersion: number;
  sourceRevision: string;
  entries: Record<string, Record<string, unknown>>;
  candidateEntries: Record<string, readonly string[]>;
  candidateLines: Record<string, Record<string, unknown>>;
  curatedSpeakerNamesByTarget: Record<string, string | null>;
} & PhraseCatalogData['generatedExamples'];
type GhosunDictionary = {
  revision: string;
  entries: Record<string, { phonetic?: string; etyma?: [string, string, string, string, number][] }>;
};

export type WebContentLexicalData = {
  questDictionary: QuestDictionary;
  phraseDictionary: PhraseDictionary;
  definitionFallbacks: DefinitionFallbacks;
  retiredVocabulary: RetiredVocabulary;
  ghosun: GhosunDictionary;
  wordLevels: {
    counts: Record<string, number>;
    junior: string[];
    senior: string[];
    cet: string[];
    cet6: string[];
    postgrad: string[];
    toefl: string[];
    ielts: string[];
    coca20000: string[];
  };
  wordCatalog: { schemaVersion: number; entries: [string, string][] };
  bundledWordAudioIndex: { schemaVersion: number; words: Record<string, string> };
};

export type WebContentWordKnowledgeData = {
  dictionary: WordKnowledgeDictionary;
  vocabularyOverrides: VocabularyOverrides;
  generatedExamples: GeneratedExamples;
  phraseBrowse: PhraseBrowseExamples;
  studyDefinitions: { schemaVersion: number; revision: string; count: number; entries: Record<string, unknown>; synonyms: Record<string, string[]> };
  studyMnemonics: { schemaVersion: number; revision: string; ghosunRevision: string; count: number; entries: Record<string, string[] | null> };
};

const CONTENT_REVISION = publicClientConfig.contentRevision;
const CONTENT_LABEL = '静态内容';
let lexicalData: WebContentLexicalData | null = null;
let wordKnowledgeData: WebContentWordKnowledgeData | null = null;
let lexicalPromise: Promise<WebContentLexicalData> | null = null;
let wordKnowledgePromise: Promise<WebContentWordKnowledgeData> | null = null;

async function readJson<T>(fileName: string, label: string): Promise<T> {
  if (!CONTENT_REVISION) throw new Error(`${CONTENT_LABEL} Web 内容版本未配置，请重新生成匹配的内容包。`);
  const url = webContentUrl(CONTENT_REVISION, `study-data/${fileName}`);
  for (const cache of ['default', 'reload'] as const) {
    let response: Response;
    try {
      response = await fetch(url, {
        cache,
        credentials: 'same-origin',
        headers: { Accept: 'application/json' },
      });
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') throw error;
      throw new Error(`无法读取${CONTENT_LABEL} ${label}，请检查本地内容包后重试。`, { cause: error });
    }
    if (!response.ok) throw new Error(`${CONTENT_LABEL} ${label}读取失败（HTTP ${response.status}）。`);
    try {
      return await response.json() as T;
    } catch (error) {
      // A missing static file can be served as the cached SPA HTML. Revalidate
      // the exact same revision once, and report the resource if it still fails.
      if (cache === 'reload') {
        const type = response.headers.get('content-type') ?? '未知内容类型';
        throw new Error(`${CONTENT_LABEL} ${label}返回的不是 JSON（HTTP ${response.status}，${type}）。请检查本地内容包是否完整。`, { cause: error });
      }
    }
  }
  throw new Error(`${CONTENT_LABEL} ${label}读取失败。`);
}

function requireObject(value: unknown, label: string): asserts value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${CONTENT_LABEL} ${label}数据结构无效，请重新生成匹配的数据包。`);
}

function validateLexicalData(value: unknown): WebContentLexicalData {
  requireObject(value, '词典');
  const { questDictionary, phraseDictionary, definitionFallbacks, retiredVocabulary, ghosun, wordLevels, wordCatalog, bundledWordAudioIndex } = value as unknown as WebContentLexicalData;
  if (questDictionary?.schemaVersion !== 2 || !questDictionary.entries
    || phraseDictionary?.schemaVersion !== 5 || !phraseDictionary.entries || !Array.isArray(phraseDictionary.studyPhrases)
    || definitionFallbacks?.schemaVersion !== 1 || !definitionFallbacks.definitions || !Array.isArray(definitionFallbacks.wordsWithoutDefinition)
    || retiredVocabulary?.schemaVersion !== 1 || !Array.isArray(retiredVocabulary.words)
    || !ghosun?.entries
    || !wordLevels || !wordLevels.counts
    || [wordLevels.junior, wordLevels.senior, wordLevels.cet, wordLevels.cet6, wordLevels.postgrad,
      wordLevels.toefl, wordLevels.ielts, wordLevels.coca20000].some((words) =>
      !Array.isArray(words) || words.some((word) => typeof word !== 'string' || !word.trim()))
    || wordCatalog?.schemaVersion !== 4 || !Array.isArray(wordCatalog.entries) || !wordCatalog.entries.length
    || wordCatalog.entries.some((entry) => !Array.isArray(entry) || entry.length !== 2
      || typeof entry[0] !== 'string' || !entry[0].trim() || typeof entry[1] !== 'string' || !entry[1].trim())
    || bundledWordAudioIndex?.schemaVersion !== 1 || !bundledWordAudioIndex.words
    || Object.entries(bundledWordAudioIndex.words).some(([word, filename]) => !word.trim()
      || typeof filename !== 'string' || !/^[A-Za-z0-9_][A-Za-z0-9_.-]*\.mp3$/.test(filename))) {
    throw new Error(`${CONTENT_LABEL}词典数据版本或结构不匹配，请重新生成完整 Web 内容。`);
  }
  if (publicClientConfig.localMode && (
    questDictionary.source !== 'ECDICT (MIT)'
    || questDictionary.studyVocabulary?.schemaVersion !== 1
    || questDictionary.studyVocabulary.sourceRevision !== CONTENT_REVISION
    || questDictionary.studyVocabulary.count !== wordCatalog.entries.length
    || new Set(wordCatalog.entries.map(([word]) => word)).size !== wordCatalog.entries.length
    || wordCatalog.entries.some(([word]) => !questDictionary.entries[word]?.[1]?.trim())
  )) {
    throw new Error('演示词典与词汇目录不匹配，请重新生成 ECDICT 演示内容包。');
  }
  return value as WebContentLexicalData;
}

async function loadLexicalData(): Promise<WebContentLexicalData> {
  const [questDictionary, phraseDictionary, definitionFallbacks, retiredVocabulary, ghosun, wordLevels, wordCatalog, bundledWordAudioIndex] = await Promise.all([
    readJson<QuestDictionary>('ecdict-quest.generated.json', '任务词典'),
    readJson<PhraseDictionary>('ecdict-phrases.json', '词组词典'),
    readJson<DefinitionFallbacks>('quest-definition-fallbacks.generated.json', '任务释义补充'),
    readJson<RetiredVocabulary>('retired-vocabulary.json', '停用词清单'),
    readJson<GhosunDictionary>('ghosun-knowledge.generated.json', '词根词源词典'),
    readJson<WebContentLexicalData['wordLevels']>('word-levels.generated.json', '单词等级目录'),
    readJson<WebContentLexicalData['wordCatalog']>('word-browse-catalog.generated.json', '单词浏览目录'),
    readJson<WebContentLexicalData['bundledWordAudioIndex']>('bundled-word-audio-words.generated.json', '单词音频索引'),
  ]);
  return validateLexicalData({ questDictionary, phraseDictionary, definitionFallbacks, retiredVocabulary, ghosun, wordLevels, wordCatalog, bundledWordAudioIndex });
}

export function getWebStudyVocabularyContract() {
  if (publicClientConfig.localMode) {
    return {
      count: getWebContentLexicalData().wordCatalog.entries.length,
      vocabularyRevision: CONTENT_REVISION,
      definitionsRevision: CONTENT_REVISION,
      mnemonicsRevision: CONTENT_REVISION,
    };
  }
  return {
    count: STUDY_VOCABULARY_COUNT,
    vocabularyRevision: STUDY_VOCABULARY_REVISION,
    definitionsRevision: STUDY_DEFINITIONS_REVISION,
    mnemonicsRevision: STUDY_MNEMONICS_REVISION,
  };
}

function validateWordKnowledgeData(value: unknown): WebContentWordKnowledgeData {
  requireObject(value, '例句');
  const { dictionary, vocabularyOverrides, generatedExamples, phraseBrowse, studyDefinitions, studyMnemonics } = value as unknown as WebContentWordKnowledgeData;
  requireObject(dictionary, '单词学习资料');
  const { count, definitionsRevision, mnemonicsRevision } = getWebStudyVocabularyContract();
  if (vocabularyOverrides?.schemaVersion !== 1 || !vocabularyOverrides.entries
    || generatedExamples?.schemaVersion !== 4 || !generatedExamples.sourceRevision
    || !generatedExamples.entries || !generatedExamples.candidateEntries || !generatedExamples.candidateLines
    || !generatedExamples.curatedSpeakerNamesByTarget
    || phraseBrowse?.schemaVersion !== 2 || phraseBrowse.sourceRevision !== generatedExamples.sourceRevision
    || !phraseBrowse.lines || !phraseBrowse.quests
    || studyDefinitions?.schemaVersion !== 3 || studyDefinitions.revision !== definitionsRevision || studyDefinitions.count !== count
    || !studyDefinitions.entries || !studyDefinitions.synonyms
    || studyMnemonics?.schemaVersion !== 1 || studyMnemonics.revision !== mnemonicsRevision
    || studyMnemonics.count !== count || studyMnemonics.ghosunRevision !== getWebContentLexicalData().ghosun.revision
    || !studyMnemonics.entries) {
    throw new Error(`${CONTENT_LABEL}例句数据版本或结构不匹配，请重新生成完整 Web 内容。`);
  }
  return value as WebContentWordKnowledgeData;
}

async function loadWordKnowledgeData(): Promise<WebContentWordKnowledgeData> {
  const [dictionary, vocabularyOverrides, generatedExamples, phraseBrowse, studyDefinitions, studyMnemonics] = await Promise.all([
    readJson<WordKnowledgeDictionary>('word-knowledge.generated.json', '单词学习资料'),
    readJson<VocabularyOverrides>('vocabulary-examples.generated.json', '精选原神例句'),
    readJson<GeneratedExamples>('genshin-study-examples.generated.json', '任务例句索引'),
    readJson<PhraseBrowseExamples>('phrase-browse-examples.generated.json', '词组例句索引'),
    readJson<WebContentWordKnowledgeData['studyDefinitions']>('study-definitions.generated.json', '学习释义'),
    readJson<WebContentWordKnowledgeData['studyMnemonics']>('study-mnemonics.generated.json', '助记资料'),
  ]);
  return validateWordKnowledgeData({ dictionary, vocabularyOverrides, generatedExamples, phraseBrowse, studyDefinitions, studyMnemonics });
}

async function loadCachedOrFetch<T>(
  key: 'lexical' | 'word-knowledge',
  fetchData: () => Promise<T>,
  validate: (value: unknown) => T,
): Promise<T> {
  const cached = await readWebStudyDataCache(key, CONTENT_REVISION);
  if (cached !== null) {
    try {
      return validate(cached);
    } catch (error) {
      console.warn(`[web-content] Ignoring invalid cached ${key} for revision ${CONTENT_REVISION}; reloading the exact revision.`, error);
      await deleteWebStudyDataCache(key);
    }
  }

  const data = validate(await fetchData());
  void writeWebStudyDataCache(key, CONTENT_REVISION, data);
  return data;
}

export async function initializeWebContentStudyData(scope: 'lexical' | 'word-knowledge' = 'word-knowledge') {
  if (!lexicalPromise) {
    const pending = loadCachedOrFetch('lexical', loadLexicalData, validateLexicalData).then((data) => { lexicalData = data; return data; });
    lexicalPromise = pending;
    void pending.catch(() => { if (lexicalPromise === pending) lexicalPromise = null; });
  }
  await lexicalPromise;
  if (scope === 'word-knowledge') {
    if (!wordKnowledgePromise) {
      const pending = Promise.all([
        loadCachedOrFetch('word-knowledge', loadWordKnowledgeData, validateWordKnowledgeData),
        initializeCharacterVoiceCatalog(),
      ])
        .then(([data]) => { wordKnowledgeData = data; return data; });
      wordKnowledgePromise = pending;
      void pending.catch(() => { if (wordKnowledgePromise === pending) wordKnowledgePromise = null; });
    }
    await wordKnowledgePromise;
  }
}

export function getWebContentLexicalData(): WebContentLexicalData {
  if (!lexicalData) throw new Error(`${CONTENT_LABEL}词典内容尚未初始化；请先完成页面内容准备。`);
  return lexicalData;
}

export function getWebContentWordKnowledgeData(): WebContentWordKnowledgeData {
  if (!wordKnowledgeData) throw new Error(`${CONTENT_LABEL}单词学习内容尚未初始化；请先完成页面内容准备。`);
  return wordKnowledgeData;
}

export function getWebContentPhraseCatalogData(): PhraseCatalogData {
  const lexical = getWebContentLexicalData();
  const examples = getWebContentWordKnowledgeData().generatedExamples;
  return { dictionary: lexical.phraseDictionary, generatedExamples: examples, phraseBrowse: getWebContentWordKnowledgeData().phraseBrowse };
}
