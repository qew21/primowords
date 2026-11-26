import { Tabs } from 'expo-router';
import { MAIN_TAB_BACK_BEHAVIOR } from '../../lib/navigation';

export default function MainTabsLayout() {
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
      <Tabs.Screen name="main" />
      <Tabs.Screen name="quests" />
      <Tabs.Screen name="stats" />
      <Tabs.Screen name="settings" />
    </Tabs>
  );
}
