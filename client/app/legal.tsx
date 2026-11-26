import { useLocalSearchParams } from 'expo-router';
import { DEFAULT_APP_LOCALE } from '../../shared/preferences';
import { LegalDocumentView } from '../components/LegalDocumentView';
import { useSafeBack } from '../hooks/useSafeBack';

function firstParam(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

export default function LegalScreen() {
  const goBack = useSafeBack();
  const params = useLocalSearchParams<{ document?: string; locale?: string }>();
  return <LegalDocumentView
    locale={firstParam(params.locale) === 'en' ? 'en' : DEFAULT_APP_LOCALE}
    type={firstParam(params.document) === 'privacy' ? 'privacy' : 'terms'}
    onBack={goBack}
  />;
}
