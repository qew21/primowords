import { useThemeStyles } from './AppThemeProvider';
import type { ReactNode } from 'react';
import { Text, View } from 'react-native';
import { spacing, type ThemePalette } from '../theme';
import { formatWordFrequencyLabel, type LocalWordFrequency } from '../lib/word-knowledge';
import { normalizePhonetic } from '../../shared/phonetics.js';

const inlineEmphasis = /(?<![\\*])\*\*\*((?=\S)[^*\n]+?(?<=\S))\*\*\*(?!\*)|(?<![\\*])\*\*((?=\S).+?(?<=\S))\*\*(?!\*)|(?<![\\*])\*(?!\*)((?=\S)[^*]+?(?<=\S))\*(?!\*)|(?<![\\\w_])__((?=\S).+?(?<=\S))__(?![\w_])|(?<![\\\w_])_(?!_)((?=\S)[^_]+?(?<=\S))_(?![\w_])/gu;

function renderEmphasis(text: string, styles: ReturnType<typeof createStyles>): ReactNode {
  const parts: ReactNode[] = [];
  let offset = 0;
  for (const match of text.matchAll(inlineEmphasis)) {
    const [token, combined, bold, italic, underscoreBold, underscoreItalic] = match;
    const index = match.index;
    parts.push(text.slice(offset, index));
    const content = combined ?? bold ?? italic ?? underscoreBold ?? underscoreItalic;
    parts.push(<Text key={index} style={[
      (combined || bold || underscoreBold) && styles.noteBold,
      (combined || italic || underscoreItalic) && styles.noteItalic,
    ]}>{renderEmphasis(content, styles)}</Text>);
    offset = index + token.length;
  }
  parts.push(text.slice(offset));
  return parts;
}

function LearningNote({ note, styles }: { note: string; styles: ReturnType<typeof createStyles> }) {
  // Ghosun notes keep their type prefix for other consumers, including study cards.
  const ghosun = /^(词根|词缀|复合) (.+?)[：:]([\s\S]+)$/.exec(note);
  if (ghosun && ghosun[3].trim()) {
    const [, label, morpheme, meaning] = ghosun;
    return <Text selectable style={styles.note}>
      <Text style={styles.noteLabel}>【{label}】</Text>{' '}
      <Text style={styles.noteBold}>{morpheme}</Text>{' '}
      {renderEmphasis(meaning.trim(), styles)}
    </Text>;
  }

  // The source uses thematic breaks to divide prose and sections. Render
  // these as spacing, since the sections already have their own label and gap.
  const prose = note
    .replace(/^[ \t]{0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (!prose) return null;

  return <Text selectable style={styles.note}>
    {prose.split('\n').map((line, index) => {
      const heading = /^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/.exec(line);
      const item = /^(\s*)([-+*]|\d+[.)])\s+(.+)$/.exec(line);
      return <Text key={index}>
        {index > 0 ? '\n' : ''}
        {heading
          ? <Text style={styles.noteLabel}>【{renderEmphasis(heading[1], styles)}】</Text>
          : item
            ? renderEmphasis(`${item[1] ? '　' : ''}${/^\d/.test(item[2]) ? item[2] : '•'} ${item[3]}`, styles)
            : renderEmphasis(line, styles)}
      </Text>;
    })}
  </Text>;
}

export function WordKnowledge({
  phonetic,
  partOfSpeech,
  definition,
  learningNotes = [],
  frequency,
  showMissingFrequency = false,
  compact = false,
  showMissingPhonetic = true,
}: {
  phonetic?: string | null;
  partOfSpeech?: string | null;
  definition?: string | null;
  learningNotes?: string[];
  frequency?: LocalWordFrequency | null;
  showMissingFrequency?: boolean;
  compact?: boolean;
  showMissingPhonetic?: boolean;
}) {
  const styles = useThemeStyles(createStyles);
  const pronunciation = normalizePhonetic(phonetic);

  const notes = [...new Set(learningNotes.map((item) => item.replace(/<[^>]*>/g, '').trim()).filter(Boolean))];
  const cleanDefinition = definition?.replace(/<[^>]*>/g, '').trim();
  // Some dictionary entries already prefix the definition with the same label.
  const compactDefinition = partOfSpeech && cleanDefinition?.startsWith(partOfSpeech)
    ? cleanDefinition.slice(partOfSpeech.length).trimStart()
    : cleanDefinition;
  const frequencyText = frequency === undefined
    ? null
    : frequency === null && !showMissingFrequency ? null : formatWordFrequencyLabel(frequency);
  return <View style={{ gap: spacing.xs }}>
    {pronunciation || showMissingPhonetic ? <Text selectable style={styles.phonetic}>{pronunciation ? `/${pronunciation}/` : '暂无音标'}</Text> : null}
    {compact ? <>
      {!!(partOfSpeech || cleanDefinition) && <Text selectable style={styles.definition}>
        {!!partOfSpeech && <Text style={styles.partOfSpeech}>{partOfSpeech}{'  '}</Text>}
        {compactDefinition}
      </Text>}
      {!!frequencyText && <Text selectable style={styles.frequency}>{frequencyText}</Text>}
    </> : <>
      {!!partOfSpeech && <Text selectable style={styles.partOfSpeech}>{partOfSpeech}</Text>}
      {!!frequencyText && <Text selectable style={styles.frequency}>{frequencyText}</Text>}
      {!!compactDefinition && <Text selectable style={styles.definition}>{compactDefinition}</Text>}
    </>}
    {!!notes.length && <View style={styles.notes}>
      {notes.map((note, index) => <LearningNote key={index} note={note} styles={styles} />)}
    </View>}
  </View>;
}

const createStyles = (colors: ThemePalette) => ({
  phonetic: { fontSize: 13, color: colors.mutedForeground },
  partOfSpeech: { fontSize: 13, color: colors.primaryDark, fontWeight: '600' as const },
  frequency: { fontSize: 12, color: colors.mutedForeground },
  definition: { fontSize: 16, lineHeight: 24, color: colors.foreground },
  notes: { gap: spacing.xs, marginTop: spacing.xs },
  note: { fontSize: 14, lineHeight: 21, color: colors.knowledgeForeground },
  noteLabel: { color: colors.primaryDark, fontWeight: '600' as const },
  noteBold: { fontWeight: '700' as const },
  noteItalic: { fontStyle: 'italic' as const },
});
