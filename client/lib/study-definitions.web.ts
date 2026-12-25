import { getWebContentWordKnowledgeData, getWebStudyVocabularyContract } from './web-content-study-data';
import { isStandardVocabularyWord } from '../../shared/standard-vocabulary';

export type StudyDefinitionGroup = { pos: string; meanings: string[] };
type Entry = [string, StudyDefinitionGroup[]?];

function readStudyDefinitionEntry(word: string): Entry | null {
  const data = getWebContentWordKnowledgeData().studyDefinitions;
  const { count, definitionsRevision } = getWebStudyVocabularyContract();
  if (data.schemaVersion !== 3 || data.revision !== definitionsRevision || data.count !== count) {
    throw new Error('内容包中的学习释义版本不匹配，请重新部署匹配的 Web 内容。');
  }
  const normalized = word.trim().toLowerCase();
  const entry = Object.prototype.hasOwnProperty.call(data.entries, normalized) ? data.entries[normalized] as Entry : undefined;
  if (!entry) {
    if (isStandardVocabularyWord(normalized)) throw new Error(`内容包中的学习释义缺少「${word}」，请重新部署匹配的 Web 内容。`);
    return null;
  }
  if (!Array.isArray(entry) || typeof entry[0] !== 'string' || !entry[0].trim() || entry.length > 2
    || (entry.length > 1 && (!Array.isArray(entry[1]) || !entry[1].length || entry[1].some(group =>
      !group || typeof group !== 'object' || typeof group.pos !== 'string' || !Array.isArray(group.meanings) || !group.meanings.length
      || group.meanings.some(meaning => typeof meaning !== 'string' || !meaning.trim()))))) {
    throw new Error(`内容包中的学习释义内容无效「${word}」，请重新部署匹配的 Web 内容。`);
  }
  return entry;
}

export function lookupStudySearchDefinition(word: string): string | null {
  return readStudyDefinitionEntry(word)?.[0] ?? null;
}

export function lookupStudyDefinitions(word: string): { brief: string; detailed: string | null; groups: StudyDefinitionGroup[]; synonymSuffix: string } | null {
  const entry = readStudyDefinitionEntry(word);
  if (!entry) return null;
  const normalized = word.trim().toLowerCase();
  const data = getWebContentWordKnowledgeData().studyDefinitions;
  const groups = entry[1] ?? [];
  const synonyms = data.synonyms[normalized];
  if (!Array.isArray(synonyms) || synonyms.some(note => typeof note !== 'string' || !note.trim())) {
    throw new Error(`内容包中的同义词内容缺失或无效「${word}」，请重新部署匹配的 Web 内容。`);
  }
  const synonymSuffix = synonyms.length ? `（${synonyms.map(note => {
    const match = /^(.*?)\s.*（([^（）]+)）$/.exec(note);
    if (!match) throw new Error(`内容包中的同义词格式无效「${word}」，请重新部署匹配的 Web 内容。`);
    return synonyms.length === 1 ? match[2] : `${match[1]} ${match[2]}`;
  }).join('；')}）` : '';
  const detailed = entry[1]
    ? groups.map(group => {
      const meanings = group.meanings.map(meaning => meaning.trim().replace(/[；;]+$/, ''));
      return `${group.pos} ${meanings.join('；')}`.trim();
    }).join('；')
    : null;
  return { brief: entry[0] + synonymSuffix, detailed, groups, synonymSuffix };
}
