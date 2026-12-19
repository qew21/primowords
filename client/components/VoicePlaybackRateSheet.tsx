import { useRef, useState } from 'react';
import { Modal, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { actionFailure } from '../lib/action-message';
import { saveVoicePlaybackRate, useVoicePlaybackRate, VOICE_PLAYBACK_RATES } from '../lib/voice-playback-rate';
import { borderRadius, spacing, typography, type ThemePalette } from '../theme';
import { useThemeStyles } from './AppThemeProvider';
import { SelectionSheet } from './SelectionSheet';

export function VoicePlaybackRateSheet({ english, onClose }: { english: boolean; onClose: () => void }) {
  const styles = useThemeStyles(createStyles);
  const selected = useVoicePlaybackRate();
  const saving = useRef(false);
  const [error, setError] = useState('');

  const choose = async (rate: number) => {
    if (saving.current) return;
    saving.current = true;
    try {
      await saveVoicePlaybackRate(rate);
      onClose();
    } catch (caught) {
      setError(actionFailure(caught, english ? 'Could not save. Tap a speed to retry.' : '未能保存，请重新选择播放速度。'));
    } finally {
      saving.current = false;
    }
  };

  return <Modal visible transparent animationType="fade" onRequestClose={onClose}>
    <SelectionSheet title={english ? 'Playback speed' : '播放速度'} onClose={onClose}>
      <Text style={styles.detail}>{english ? 'Applies to quests, character voices and example sentences.' : '剧情、角色语音和例句共用同一播放速度。'}</Text>
      <View style={styles.options}>
        {VOICE_PLAYBACK_RATES.map(rate => <TouchableOpacity
          key={rate}
          accessibilityRole="radio"
          accessibilityLabel={english ? `Playback speed ${rate}x` : `播放速度 ${rate} 倍`}
          accessibilityState={{ checked: selected === rate }}
          onPress={() => void choose(rate)}
          style={[styles.option, selected === rate && styles.active]}
        ><Text style={[styles.label, selected === rate && styles.activeLabel]}>{rate}×</Text></TouchableOpacity>)}
      </View>
      {error || selected === 'error' ? <Text accessibilityRole="alert" style={styles.detail}>
        {error || (english ? 'Previous speed unavailable. Choose a speed to continue.' : '原播放速度不可用，请重新选择。')}
      </Text> : null}
    </SelectionSheet>
  </Modal>;
}

const createStyles = (colors: ThemePalette) => StyleSheet.create({
  detail: { color: colors.mutedForeground, fontSize: typography.sizes.sm, lineHeight: 20 },
  options: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, paddingTop: spacing.sm },
  option: { flexBasis: '22%', flexGrow: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: borderRadius.lg, backgroundColor: colors.muted },
  active: { backgroundColor: colors.primary },
  label: { color: colors.foreground, fontSize: typography.sizes.sm, fontWeight: typography.weights.bold },
  activeLabel: { color: colors.primaryForeground },
});
