import AsyncStorage from '@react-native-async-storage/async-storage';
import { CURRENT_LEGAL_VERSION } from '../../shared/legal';

export const PRIVACY_CONSENT_KEY = 'privacy-consent-v1';

export async function hasCurrentPrivacyConsent(): Promise<boolean> {
  const raw = await AsyncStorage.getItem(PRIVACY_CONSENT_KEY);
  if (raw === null) return false;
  let record: unknown;
  try { record = JSON.parse(raw); } catch { throw new Error('隐私确认记录无法读取，请重新确认隐私政策。'); }
  if (!record || typeof record !== 'object' || !('version' in record) || !('acceptedAt' in record)
    || typeof record.version !== 'string' || typeof record.acceptedAt !== 'string'
    || !Number.isFinite(Date.parse(record.acceptedAt))) {
    throw new Error('隐私确认记录格式无效，请重新确认隐私政策。');
  }
  return record.version === CURRENT_LEGAL_VERSION;
}

export async function acceptCurrentPrivacyPolicy(): Promise<void> {
  await AsyncStorage.setItem(PRIVACY_CONSENT_KEY, JSON.stringify({
    version: CURRENT_LEGAL_VERSION,
    acceptedAt: new Date().toISOString(),
  }));
}
