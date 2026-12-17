import { Redirect } from 'expo-router';

// Browser API credentials are only supported by the local Web preview.
export default function BrowserAiSettings() {
  return <Redirect href="/settings" />;
}
