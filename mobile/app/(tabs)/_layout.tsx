import { Ionicons } from "@expo/vector-icons";
import { Tabs } from "expo-router";
import type { ComponentProps } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { tapFeedback } from "@/lib/device/haptics";
import { usePalette } from "@/lib/theme";

type IconName = ComponentProps<typeof Ionicons>["name"];

/**
 * Home is the bar's anchor, so deep links into a tab always leave a way back
 * to the rest of the app.
 */
export const unstable_settings = { anchor: "index" };

/**
 * One bottom-bar destination, with a restrained active-state change.
 *
 * The navigator's own `color` prop is deliberately not taken: its type is an
 * internal ColorValue that Ionicons does not accept, so the icon picks the
 * emerald/gold token itself from the current palette.
 */
function tabIcon(name: IconName, focusedName: IconName) {
  return function TabIcon({ focused, size }: { focused: boolean; size: number }) {
    const palette = usePalette();
    return (
      <Ionicons
        name={focused ? focusedName : name}
        color={focused ? palette.primary : palette.muted}
        size={size}
      />
    );
  };
}

export default function TabsLayout() {
  const palette = usePalette();
  const insets = useSafeAreaInsets();
  return (
    <Tabs
      screenListeners={{ tabPress: () => tapFeedback() }}
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: palette.primary,
        tabBarInactiveTintColor: palette.muted,
        tabBarLabelStyle: { fontSize: 11, fontWeight: "600" },
        // Room for the icon and its label above the phone's own bottom bar.
        tabBarStyle: {
          backgroundColor: palette.surface,
          borderTopColor: palette.border,
          height: 62 + insets.bottom,
          paddingTop: 6,
          paddingBottom: insets.bottom + 8,
        },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{ title: "Home", tabBarIcon: tabIcon("home-outline", "home") }}
      />
      <Tabs.Screen
        name="discover"
        options={{ title: "Discover", tabBarIcon: tabIcon("compass-outline", "compass") }}
      />
      <Tabs.Screen
        name="saved"
        options={{ title: "Saved", tabBarIcon: tabIcon("bookmark-outline", "bookmark") }}
      />
      <Tabs.Screen
        name="activity"
        options={{ title: "Activity", tabBarIcon: tabIcon("receipt-outline", "receipt") }}
      />
      <Tabs.Screen
        name="bills"
        options={{
          title: "My Bills",
          tabBarAccessibilityLabel: "My Bills",
          tabBarIcon: tabIcon("document-text-outline", "document-text"),
        }}
      />
      <Tabs.Screen
        name="account"
        options={{ title: "Profile", tabBarIcon: tabIcon("person-outline", "person") }}
      />
      {/* __WALLET_TAB__ */}
    </Tabs>
  );
}
