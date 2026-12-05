import { NativeTabs } from 'expo-router/unstable-native-tabs';

import { syncNeedsOwner } from '@/src/core/sync';
import { colors, font } from '@/src/ui/theme';
import { useSyncStatus } from '@/src/ui/useSync';

export default function TabsLayout() {
  const syncNeedsYou = syncNeedsOwner(useSyncStatus(), new Date());
  return (
    <NativeTabs
      tintColor={colors.tint}
      labelStyle={font.semibold}
      badgeBackgroundColor={colors.caution}
    >
      <NativeTabs.Trigger name="(today)">
        <NativeTabs.Trigger.Icon
          renderingMode="template"
          src={{
            default: require('@/assets/tabs/today.png'),
            selected: require('@/assets/tabs/today-selected.png'),
          }}
        />
        <NativeTabs.Trigger.Label>Today</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="garden">
        <NativeTabs.Trigger.Icon
          renderingMode="template"
          src={{
            default: require('@/assets/tabs/garden.png'),
            selected: require('@/assets/tabs/garden-selected.png'),
          }}
        />
        <NativeTabs.Trigger.Label>Garden</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="settings">
        <NativeTabs.Trigger.Icon
          renderingMode="template"
          src={{
            default: require('@/assets/tabs/settings.png'),
            selected: require('@/assets/tabs/settings-selected.png'),
          }}
        />
        <NativeTabs.Trigger.Label>Settings</NativeTabs.Trigger.Label>
        {/* A Badge with words shows whatever its `hidden` says: rendered only while needed. */}
        {syncNeedsYou && <NativeTabs.Trigger.Badge>!</NativeTabs.Trigger.Badge>}
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}
