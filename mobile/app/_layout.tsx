import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { useTabletRotation } from "@/lib/device/rotation";
import { SessionProvider } from "@/lib/session";

export default function RootLayout() {
  // Tablets may be held sideways; phones stay upright.
  useTabletRotation();
  return (
    <SafeAreaProvider>
      <SessionProvider>
        <StatusBar style="auto" />
        <Stack screenOptions={{ headerShown: false }} />
      </SessionProvider>
    </SafeAreaProvider>
  );
}
