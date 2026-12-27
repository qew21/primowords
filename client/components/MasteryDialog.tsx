import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { borderRadius, spacing, typography, type ThemePalette } from '../theme';
import { useThemeStyles } from './AppThemeProvider';

type Props = {
  word: string;
  en: boolean;
  reset?: boolean;
  readFailed?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
};

export function MasteryDialog({ word, en, reset, readFailed, onCancel, onConfirm }: Props) {
  const styles = useThemeStyles(createStyles);
  const title = reset ? (en ? 'Study again?' : '重新学习？') : (en ? 'Mark as mastered?' : '标为已掌握？');
  const message = reset
    ? (en ? 'This will count as new from the next study day. Your history and today’s plan will stay the same.'
      : '从下个学习日起，这一项会按新内容安排。今天的学习计划和历史记录不变。')
    : (en ? 'This item will stop appearing in reviews. Next time, tap the double check to mark it directly. You can undo each mark for 5 seconds before rating another card or leaving Study.'
      : '标记后不再安排复习。下次点双勾图标即可直接标记。每次标记后都有 5 秒可以撤销，给下一项评分或离开学习页后撤销结束。');
  return <Modal transparent animationType="fade" onRequestClose={onCancel} statusBarTranslucent>
    <View style={styles.overlay}>
      <Pressable accessible={false} style={StyleSheet.absoluteFill} onPress={onCancel} />
      <View style={styles.dialog} accessibilityViewIsModal>
        <ScrollView bounces={false} style={styles.body}>
          <Text accessibilityRole="header" style={styles.title}>{title}</Text>
          <Text style={styles.word}>{word}</Text>
          <Text style={styles.message}>{message}</Text>
          {readFailed && <Text accessibilityRole="alert" style={styles.message}>{en ? 'Could not read this preference. Confirm to save it again.' : '未能读取提示设置，确认后会重新保存。'}</Text>}
        </ScrollView>
        <View style={styles.actions}>
          <Pressable accessibilityRole="button" onPress={onCancel} style={({ pressed }) => [styles.button, styles.secondary, pressed && styles.pressed]}>
            <Text style={styles.cancel}>{en ? 'Cancel' : '取消'}</Text>
          </Pressable>
          <Pressable accessibilityRole="button" onPress={onConfirm} style={({ pressed }) => [styles.button, styles.primary, pressed && styles.pressed]}>
            <Text style={styles.confirm}>{reset ? (en ? 'Study again' : '重新学习') : (en ? 'Mark as mastered' : '确认掌握')}</Text>
          </Pressable>
        </View>
      </View>
    </View>
  </Modal>;
}

const createStyles = (colors: ThemePalette) => StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0, 0, 0, 0.42)', justifyContent: 'center', alignItems: 'center', padding: spacing.lg },
  dialog: { width: '100%', maxWidth: 380, maxHeight: '85%', padding: spacing.lg, backgroundColor: colors.surface, borderRadius: borderRadius.lg },
  body: { flexGrow: 0 },
  title: { fontSize: typography.sizes.lg, fontWeight: '700', color: colors.foreground },
  word: { marginVertical: spacing.md, fontSize: typography.sizes.xl, fontWeight: '700', color: colors.primary },
  message: { fontSize: typography.sizes.sm, lineHeight: 22, color: colors.mutedForeground },
  actions: { flexDirection: 'row', marginTop: spacing.lg, gap: spacing.sm },
  button: { minHeight: 44, justifyContent: 'center', alignItems: 'center', borderRadius: borderRadius.md, padding: spacing.sm },
  secondary: { flex: 1, backgroundColor: colors.primarySoft },
  primary: { flex: 1.5, backgroundColor: colors.primary },
  pressed: { opacity: 0.75 },
  cancel: { color: colors.primary, fontWeight: '600', textAlign: 'center' },
  confirm: { color: colors.primaryForeground, fontWeight: '600', textAlign: 'center' },
});
