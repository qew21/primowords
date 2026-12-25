import { VocabularyView } from '../../components/VocabularyView';
import { useTabBack } from '../../hooks/useTabBack';
import { useAppPreferences } from '../../lib/app-preferences';

export default function LookupScreen() {
  const { locale } = useAppPreferences();
  useTabBack(undefined, locale);
  return <VocabularyView lookup />;
}
