import { ReaderControlIcon } from '../components/ReaderControlIcon';
import { useEffect, useRef, useState } from 'react';
import { useAppPreferences } from '../lib/app-preferences';
import { useAppTheme } from '../components/AppThemeProvider';
import { useSafeBack } from '../hooks/useSafeBack';
import { desktopActions, desktopBinding, desktopKey, type DesktopAction, updateWebDesktopPreferences, useWebDesktopPreferences, validDesktopBinding } from '../lib/web-desktop';

const actions = Object.keys(desktopActions) as DesktopAction[];
const labels = { Space: 'Space', ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓' } as Record<string, string>;

export default function KeyboardShortcutsScreen() {
  const { locale, wordStudyEnabled } = useAppPreferences();
  const english = locale === 'en';
  const back = useSafeBack(undefined, '/settings');
  const { colors } = useAppTheme();
  const preferences = useWebDesktopPreferences();
  const buttonStyle = { color: colors.foreground, background: colors.surface, border: `1px solid ${colors.border}`,
    borderRadius: 8, padding: '8px 12px', font: 'inherit', cursor: 'pointer' };
  const [recording, setRecording] = useState<DesktopAction | null>(null);
  const [message, setMessage] = useState('');
  const capture = useRef<HTMLButtonElement>(null);
  const actionLabel = (action: DesktopAction) => english ? desktopActions[action].en : desktopActions[action].label;
  useEffect(() => { if (recording) capture.current?.focus(); }, [recording]);

  function save(action: DesktopAction, key: string | null) {
    try {
      updateWebDesktopPreferences({ bindings: { ...preferences.bindings, [action]: key } });
      setMessage('');
      setRecording(null);
    } catch {
      setMessage(english ? 'Could not save this browser preference.' : '无法保存浏览器偏好。');
    }
  }

  return <main data-shortcut-editor style={{ overflow: 'auto', flex: 1, background: colors.background, color: colors.foreground }}>
    <div style={{ maxWidth: 800, margin: '0 auto', padding: '24px 20px 40px' }}>
      <button type="button" style={{ ...buttonStyle, display: 'inline-flex', alignItems: 'center', gap: 6 }} onClick={back}>
        <ReaderControlIcon kind="back" size={17} color={colors.foreground} />{english ? 'Back' : '返回'}
      </button>
      <h1>{english ? 'Keyboard shortcuts' : '键盘快捷键'}</h1>
      <p>{english ? 'Select a shortcut and press a new key. Navigation uses Shift and a letter. Changes are saved in this browser.' : '选择一个快捷键后按下新按键。导航快捷键使用 Shift 加字母，设置保存在当前浏览器。'}</p>
      <p>{english ? 'Look up a word in task dialogue: hold Ctrl and hover over the word. Release Ctrl to use the open popup.' : '任务对话查词：按住 Ctrl，将鼠标停在单词上。浮窗打开后可以松开 Ctrl，切换释义和笔记。'}</p>
      <p role="status" style={{ minHeight: 22, color: colors.primary }}>{message}</p>
      {actions.filter(action => wordStudyEnabled || ['quests', 'settings', 'play'].includes(action)).map(action => <div key={action} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, borderBottom: `1px solid ${colors.border}`, padding: '12px 0' }}>
        <strong style={{ flex: '1 1 170px' }}>{actionLabel(action)}</strong>
        <button type="button" style={{ ...buttonStyle, minWidth: 115, background: recording === action ? colors.primarySoft : colors.surface }} ref={recording === action ? capture : undefined} aria-label={`${english ? 'Change' : '更改'} ${actionLabel(action)}`}
          onClick={() => { setMessage(''); setRecording(action); }}
          onBlur={() => setRecording(current => current === action ? null : current)}
          onKeyDown={event => {
            if (recording !== action || event.key === 'Tab') return;
            event.preventDefault();
            event.stopPropagation();
            if (event.key === 'Escape') { setRecording(null); setMessage(''); return; }
            const key = desktopKey(event.nativeEvent);
            if (!key || !validDesktopBinding(action, key)) {
              setMessage(english ? 'This key is unavailable for this action.' : '此操作不能绑定这个按键。');
              return;
            }
            const conflict = actions.find(other => other !== action && desktopBinding(other, preferences.bindings).includes(key));
            if (conflict) {
              setMessage(english ? `This key is assigned to ${actionLabel(conflict)}.` : `此按键已用于「${actionLabel(conflict)}」。`);
              return;
            }
            save(action, key);
          }}>{recording === action ? (english ? 'Press a key…' : '请按键…') : desktopBinding(action, preferences.bindings).map(key => labels[key] ?? key).join(' / ') || (english ? 'Unassigned' : '未绑定')}</button>
        <button type="button" style={buttonStyle} disabled={!desktopBinding(action, preferences.bindings).length} onClick={() => save(action, null)}>{english ? 'Clear' : '清除'}</button>
      </div>)}
      <p><button type="button" style={buttonStyle} onClick={() => {
        try { updateWebDesktopPreferences({ bindings: {} }); setMessage(''); }
        catch { setMessage(english ? 'Could not restore defaults.' : '无法恢复默认快捷键。'); }
      }}>{english ? 'Restore defaults' : '恢复默认'}</button></p>
    </div>
  </main>;
}
