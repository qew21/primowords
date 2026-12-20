import { Alert, Platform } from 'react-native';

// React Native Web's Alert.alert is empty. Never run a destructive action
// just because a platform did not show the confirmation.
export function confirmAction(english: boolean, title: string, detail: string, action: string, onConfirm: () => void) {
  if (Platform.OS === 'web') {
    if (window.confirm(`${title}\n\n${detail}`)) onConfirm();
    return;
  }
  Alert.alert(title, detail, [
    { text: english ? 'Cancel' : '取消', style: 'cancel' },
    { text: action, style: 'destructive', onPress: onConfirm },
  ]);
}

export function showActionError(title: string, detail: string) {
  if (Platform.OS === 'web') window.alert(`${title}\n\n${detail}`);
  else Alert.alert(title, detail);
}
