import { useEffect, useState } from 'react';
import { Platform } from 'react-native';
import { recordAppLog } from '../lib/app-logger';
import { useAppPreferences } from '../lib/app-preferences';
import { getLocalBattleVoiceCatalog, loadLocalBattleVoiceCatalogAsync } from '../lib/battle-voice-store';
import type { CharacterVoice } from '../types/genshin';

export function useBattleVoiceCatalog() {
  const english = useAppPreferences().locale === 'en';
  const [catalog, setCatalog] = useState<readonly CharacterVoice[] | null>(() => (
    Platform.OS === 'web' ? null : getLocalBattleVoiceCatalog()
  ));
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (Platform.OS !== 'web') return;
    let active = true;
    void loadLocalBattleVoiceCatalogAsync().then((entries) => {
      if (active) setCatalog(entries);
    }).catch((caught: unknown) => {
      if (!active) return;
      recordAppLog('warn', ['[archive] load battle voices', caught]);
      setFailed(true);
    });
    return () => { active = false; };
  }, []);

  return { catalog, error: failed ? (english ? 'Reopen to retry' : '请重新打开') : null };
}
