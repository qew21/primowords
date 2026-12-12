import { Pressable, Text, View } from 'react-native';
import { useAppTheme } from './AppThemeProvider';

export function PersonalDecks({ onBack }: { userId: string; onBack: () => void; onLookup: (word: string) => void }) {
  const { colors } = useAppTheme();
  return <View style={{ padding: 20, gap: 16 }}>
    <Pressable onPress={onBack}><Text style={{ color: colors.primary }}>返回阅读</Text></Pressable>
    <Text style={{ color: colors.foreground }}>请在 Web 端导入和复习此浏览器中的个人牌组。</Text>
  </View>;
}
