import { useState } from 'react';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { createSegmentedControlStyles, type ThemePalette } from '../theme';
import { useAppTheme, useThemeStyles } from './AppThemeProvider';

type ToggleProps = {
  label: string;
  english?: boolean;
  value: boolean | null;
  disabled?: boolean;
  onChange: (enabled: boolean) => void;
  retrySelected?: boolean;
};

export function SettingToggle({label, english, value, disabled = false, onChange, retrySelected}: ToggleProps) {
  const styles = useThemeStyles(createStyles);
  return <View style={styles.segment}>
    {[false, true].map(enabled => {
      const selected = value === enabled;
      const action = english ? (enabled ? 'Enable ' : 'Disable ') : (enabled ? '开启' : '关闭');
      return <TouchableOpacity key={String(enabled)} accessibilityRole="button"
        accessibilityLabel={action + label} aria-selected={selected}
        accessibilityState={{selected, disabled}} disabled={disabled}
        onPress={() => { if (!selected || retrySelected) onChange(enabled); }}
        style={[styles.segmentButton, selected && styles.segmentButtonActive]}>
        <Text style={[styles.segmentText, selected && styles.segmentTextActive]}>
          {english ? (enabled ? 'On' : 'Off') : (enabled ? '开' : '关')}
        </Text>
      </TouchableOpacity>;
    })}
  </View>;
}

export function SheetCloseButton({label, disabled, onPress}: {
  label: string; disabled?: boolean; onPress: () => void;
}) {
  const {colors} = useAppTheme();
  const styles = useThemeStyles(createStyles);
  const [focused, setFocused] = useState(false);
  return <TouchableOpacity accessibilityRole="button" accessibilityLabel={label}
    disabled={disabled} onPress={onPress} hitSlop={2}
    onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
    style={[styles.close, focused && styles.focused, disabled && styles.disabled]}>
    <Ionicons name="close" size={21} color={focused ? colors.primaryDark : colors.mutedForeground} accessible={false} />
  </TouchableOpacity>;
}

// RN Web accepts CSS "none". Native ViewStyle only supports painted outlines.
const browserOutline: object = Platform.OS === 'web' ? {outlineStyle: 'none'} : {};
const createStyles = (colors: ThemePalette) => StyleSheet.create({
  ...createSegmentedControlStyles(colors),
  close: {width: 40, height: 40, alignItems: 'center', justifyContent: 'center', borderRadius: 20,
    ...browserOutline},
  focused: {backgroundColor: colors.muted},
  disabled: {opacity: 0.5},
});
