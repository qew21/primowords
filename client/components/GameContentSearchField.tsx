import { useAppPreferences } from '../lib/app-preferences';
import Feather from '@expo/vector-icons/Feather';
import { useState } from 'react';
import { StyleSheet, TextInput, TouchableOpacity, View } from 'react-native';
import { useAppTheme, useThemeStyles } from './AppThemeProvider';
import { spacing, surfaceRadius, typography, type ThemePalette } from '../theme';

type SearchFieldProps = { query: string; onSubmit: (query: string) => void; onFocus?: () => void; onBlur?: () => void };

export function GameContentSearchField(props: SearchFieldProps) {
  // Reset the draft when navigation or an explicit clear changes the committed query.
  return <SearchInput key={props.query} {...props} />;
}

function SearchInput({ query, onSubmit, onFocus, onBlur }: SearchFieldProps) {
  const styles = useThemeStyles(createStyles);
  const { colors } = useAppTheme();
  const english = useAppPreferences().locale === 'en';
  const [draft, setDraft] = useState(query);
  return <View style={styles.searchBox}>
    <Feather name="search" size={19} color={colors.mutedForeground} />
    <TextInput onFocus={onFocus} onBlur={onBlur} accessibilityLabel={english ? 'Search game content' : '搜索全部游戏内容'} accessibilityHint={english ? 'Press Enter to search' : '输入后按键盘搜索键执行搜索'} value={draft} onChangeText={setDraft} onSubmitEditing={(event) => onSubmit(event.nativeEvent.text.trim())} placeholder={english ? 'Search quests and game text…' : '搜索任务、设定或正文…'} placeholderTextColor={colors.mutedForeground} style={styles.input} returnKeyType="search" submitBehavior="blurAndSubmit" />
    {!!draft.length && <TouchableOpacity accessibilityRole="button" accessibilityLabel={english ? 'Clear search' : '清空搜索'} onPress={() => { setDraft(''); onSubmit(''); }} style={styles.clear}><Feather name="x" size={17} color={colors.mutedForeground} /></TouchableOpacity>}
  </View>;
}

const createStyles = (colors: ThemePalette) => StyleSheet.create({
  searchBox: { flex: 1, minHeight: 50, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md, borderRadius: surfaceRadius.card, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  input: { flex: 1, minHeight: 48, color: colors.foreground, fontSize: typography.sizes.sm },
  clear: { minWidth: 30, minHeight: 40, alignItems: 'center', justifyContent: 'center' },
});
