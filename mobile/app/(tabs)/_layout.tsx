import { Ionicons } from "@expo/vector-icons";
import { Tabs } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { usePalette } from "@/lib/theme";

export default function TabsLayout() {
  const palette = usePalette();
  const insets = useSafeAreaInsets();
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: palette.primary,
        tabBarInactiveTintColor: palette.muted,
        // Room for the icon and its label above the phone's own bottom bar.
        tabBarStyle: { backgroundColor: palette.background, borderTopColor: palette.border, height: 60 + insets.bottom, paddingTop: 6, paddingBottom: insets.bottom + 8 },
      }}
    >
      <Tabs.Screen name="index" options={{ title: "Home", tabBarIcon: ({ focused, size }) => <Ionicons name="home-outline" color={focused ? palette.primary : palette.muted} size={size} /> }} />
      <Tabs.Screen name="account" options={{ title: "Account", tabBarIcon: ({ focused, size }) => <Ionicons name="person-outline" color={focused ? palette.primary : palette.muted} size={size} /> }} />
      {/* __WALLET_TAB__ */}
    </Tabs>
  );
}
