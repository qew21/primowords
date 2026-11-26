import { Text, type TextStyle, type StyleProp } from 'react-native';
import { contentSearchRange } from '../lib/game-content-search';
import { useAppTheme } from './AppThemeProvider';

export function ContentSearchText({ text, query, style, numberOfLines, selectable = true }: { text: string; query?: string; style?: StyleProp<TextStyle>; numberOfLines?: number; selectable?: boolean }) {
  const { colors } = useAppTheme();
  const range = query ? contentSearchRange(text, query) : null;
  return <Text selectable={selectable} style={style} numberOfLines={numberOfLines}>{range ? <>{text.slice(0, range[0])}<Text style={{ backgroundColor: colors.primarySoft, color: colors.primaryDark, fontWeight: '700' }}>{text.slice(...range)}</Text>{text.slice(range[1])}</> : text}</Text>;
}
