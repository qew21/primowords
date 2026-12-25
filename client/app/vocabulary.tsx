import { useLocalSearchParams } from 'expo-router';
import { VocabularyView } from '../components/VocabularyView';
import { useSafeBack } from '../hooks/useSafeBack';

export default function VocabularyScreen() {
  const goBack = useSafeBack(undefined, '/settings');
  const { scope } = useLocalSearchParams<{ scope?: string }>();
  return <VocabularyView routeScope={scope} goBack={goBack} />;
}
