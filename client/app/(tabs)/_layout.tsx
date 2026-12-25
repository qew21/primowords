import { Tabs } from 'expo-router';
import { MAIN_TAB_BACK_BEHAVIOR } from '../../lib/navigation';
import { useAppPreferences } from '../../lib/app-preferences';

export default function MainTabsLayout() {
  const { wordStudyEnabled } = useAppPreferences();
  return (
    <Tabs
      backBehavior={MAIN_TAB_BACK_BEHAVIOR}
      detachInactiveScreens={false}
      screenOptions={{
        headerShown: false,
        lazy: true,
        animation: 'none',
      }}
      tabBar={() => null}
    >
      <Tabs.Protected guard={wordStudyEnabled}>
        <Tabs.Screen name="main" />
      </Tabs.Protected>
      <Tabs.Screen name="quests" />
      <Tabs.Protected guard={wordStudyEnabled}>
        <Tabs.Screen name="lookup" />
      </Tabs.Protected>
      <Tabs.Screen name="settings" />
    </Tabs>
  );
}
