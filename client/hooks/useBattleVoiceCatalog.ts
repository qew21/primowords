import { useEffect, useState } from 'react';
import { Platform } from 'react-native';
import { getLocalBattleVoiceCatalog, loadLocalBattleVoiceCatalogAsync } from '../lib/battle-voice-store';
import type { CharacterVoice } from '../types/genshin';

export function useBattleVoiceCatalog() {
  const [catalog, setCatalog] = useState<readonly CharacterVoice[] | null>(() => (
    Platform.OS === 'web' ? null : getLocalBattleVoiceCatalog()
  ));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (Platform.OS !== 'web') return;
    let active = true;
    void loadLocalBattleVoiceCatalogAsync().then((entries) => {
      if (active) setCatalog(entries);
    }).catch((caught: unknown) => {
      if (active) setError(caught instanceof Error ? caught.message : '战斗语音目录加载失败，请重新打开后重试。');
    });
    return () => { active = false; };
  }, []);

  return { catalog, error };
}
