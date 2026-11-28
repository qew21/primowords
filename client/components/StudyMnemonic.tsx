import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import MarkdownIt from 'markdown-it';
import RenderHTML from 'react-native-render-html';
import { useThemeStyles } from './AppThemeProvider';
import { spacing, typography, type ThemePalette } from '../theme';

const markdown = new MarkdownIt({ html: false, breaks: true, linkify: false });
markdown.disable('image');

export function StudyMnemonic({ note }: { note: string }) {
  const styles = useThemeStyles(createStyles);
  const [width, setWidth] = useState(0);
  const source = useMemo(() => ({
    html: markdown.render(note
      .replace(/<br\s*\/?>|<\/(?:div|p)>/gi, '\n')
      .replace(/<\/?(?:b|strong)(?:\s[^<>]*)?>/gi, '**')
      .replace(/<\/?(?:i|em)(?:\s[^<>]*)?>/gi, '*')
      .replace(/<\/?(?:font|span|div|p)(?:\s[^<>]*)?>/gi, '')
      .replace(/\s+---\s+#{1,6}\s*$/u, '')),
  }), [note]);

  return <View onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)}>
    {width > 0 ? <RenderHTML source={source} contentWidth={width} baseStyle={styles.text} tagsStyles={styles.tags} /> : null}
  </View>;
}

const createStyles = (colors: ThemePalette) => ({
  ...StyleSheet.create({
    text: { fontSize: typography.sizes.sm, lineHeight: 21, color: colors.foreground },
  }),
  tags: {
    p: { marginTop: 0, marginBottom: spacing.xs },
    ul: { marginTop: 0, marginBottom: spacing.xs },
    ol: { marginTop: 0, marginBottom: spacing.xs },
  },
});
