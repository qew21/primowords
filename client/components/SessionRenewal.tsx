import { useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import type { AppLocale } from '../../shared/preferences';
import { ApiResponseError, renewNativeSession } from '../lib/api';
import { recordAppLog } from '../lib/app-logger';
import { useAppTheme } from './AppThemeProvider';
import { FormInput } from './KeyboardViewport';

// Only mounted inside a user-opened action. A background 401 must never
// display a dialog over a lesson or take the user away from a draft.
export function SessionRenewal({ locale, onRenewed, expanded = false }: {
  locale: AppLocale;
  onRenewed: () => void;
  expanded?: boolean;
}) {
  const { colors } = useAppTheme();
  const zh = locale === 'zh';
  const [open, setOpen] = useState(expanded);
  const [password, setPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [hint, setHint] = useState('');
  const busy = useRef(false);
  const submit = async () => {
    if (!password || busy.current) return;
    busy.current = true;
    setSaving(true);
    setHint('');
    try {
      await renewNativeSession(password);
    } catch (error) {
      recordAppLog('warn', ['[auth] renewal not completed', error instanceof ApiResponseError ? error.status : 'unavailable']);
      const status = error instanceof ApiResponseError ? error.status : 0;
      setHint(status === 401 ? (zh ? '密码不正确，请重新输入。' : 'Check your password and try again.')
        : status === 429 ? (zh ? '请稍后再试。' : 'Try again later.')
        : zh ? '暂时无法登录，请检查网络后重试。' : 'Check your connection and try again.');
      return;
    } finally {
      setPassword('');
      busy.current = false;
      setSaving(false);
    }
    onRenewed();
  };
  if (!open) return <TouchableOpacity accessibilityRole="button" onPress={() => setOpen(true)} style={styles.action}>
    <Text style={{ color: colors.primary }}>{zh ? '重新登录' : 'Sign in again'}</Text>
  </TouchableOpacity>;
  return <View style={styles.form}>
    <Text style={{ color: colors.foreground }}>{zh ? '输入当前账号的密码继续。' : 'Enter your current account password to continue.'}</Text>
    <FormInput accessibilityLabel={zh ? '当前密码' : 'Current password'} secureTextEntry autoCapitalize="none"
      autoComplete="current-password" autoCorrect={false} value={password} editable={!saving}
      placeholder={zh ? '当前密码' : 'Current password'} placeholderTextColor={colors.mutedForeground}
      style={[styles.input, { color: colors.foreground, borderColor: colors.border }]}
      onChangeText={value => { setPassword(value); setHint(''); }} returnKeyType="done" onSubmitEditing={() => void submit()} />
    {!!hint && <Text accessibilityRole="alert" style={{ color: colors.error }}>{hint}</Text>}
    <View style={styles.row}>
      {!expanded && <TouchableOpacity accessibilityRole="button" disabled={saving} style={styles.action}
        onPress={() => { setOpen(false); setPassword(''); setHint(''); }}>
        <Text style={{ color: colors.mutedForeground }}>{zh ? '取消' : 'Cancel'}</Text>
      </TouchableOpacity>}
      <TouchableOpacity accessibilityRole="button" disabled={saving || !password}
        style={[styles.action, { backgroundColor: colors.primary, opacity: password ? 1 : 0.55 }]}
        onPress={() => void submit()}>
        {saving ? <ActivityIndicator color={colors.primaryForeground} /> :
          <Text style={{ color: colors.primaryForeground }}>{zh ? '确认登录' : 'Sign in'}</Text>}
      </TouchableOpacity>
    </View>
  </View>;
}

const styles = StyleSheet.create({
  form: { gap: 10 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 8 },
  action: { minHeight: 44, paddingHorizontal: 16, alignItems: 'center', justifyContent: 'center', borderRadius: 12 },
  input: { minHeight: 46, borderWidth: 1, paddingHorizontal: 12, borderRadius: 12, fontSize: 16 },
});
