import { useEffect, useRef } from "react";
import { router, Stack, usePathname } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { onNotificationTap } from "@/lib/device/notifications";
import { useTabletRotation } from "@/lib/device/rotation";
import { markWelcomeHandled, wasWelcomeHandled } from "@/lib/launch";
import { SessionProvider, useSession } from "@/lib/session";
import { usePalette } from "@/lib/theme";

/** Tapping a Helpr notification opens the inbox, wherever the app was. */
function NotificationTaps() {
  useEffect(() => onNotificationTap(() => router.push("/notifications")), []);
  return null;
}

/**
 * Once per cold launch: when nobody is signed in and the visitor has not yet
 * answered the welcome front door, open it. Each welcome choice (create an
 * account, sign in, or "Browse bills first") records the answer in launch.ts,
 * so the welcome screen never pushes itself in again this launch.
 */
function WelcomeGate() {
  const { session, loading, accountsAvailable } = useSession();
  const pathname = usePathname();
  const checked = useRef(false);

  useEffect(() => {
    if (checked.current) return;
    if (loading || !accountsAvailable) return;
    if (wasWelcomeHandled()) return;
    // Only the launch entry may be redirected; a deep link keeps its own screen.
    if (pathname !== "/" && pathname !== "") return;
    checked.current = true;
    markWelcomeHandled();
    if (!session) router.push("/welcome");
  }, [loading, session, accountsAvailable, pathname]);

  return null;
}

export default function RootLayout() {
  // Tablets may be held sideways; phones stay upright.
  useTabletRotation();
  const palette = usePalette();
  return (
    <SafeAreaProvider>
      <SessionProvider>
        <StatusBar style="auto" />
        <NotificationTaps />
        <WelcomeGate />
        {/*
          Every screen the app ships with is registered here so a tap from
          anywhere in the UI always lands on a real destination: the welcome
          front door, auth, the tab shell, a bill and its contribution flow,
          identity verification, the notification inbox, settings, the legal
          documents, the administration queue and the not-found fallback.
        */}
        <Stack
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: palette.background },
          }}
        >
          <Stack.Screen name="index" />
          <Stack.Screen name="welcome" />
          <Stack.Screen name="auth" />
          <Stack.Screen name="(tabs)" />
          <Stack.Screen name="bills/[id]" />
          <Stack.Screen name="contribute" />
          <Stack.Screen name="submit-bill" />
          <Stack.Screen name="submit" />
          <Stack.Screen name="verify" />
          <Stack.Screen name="notifications" />
          <Stack.Screen name="settings" />
          <Stack.Screen name="legal/[doc]" />
          <Stack.Screen name="admin/settlements" />
          <Stack.Screen name="+not-found" />
        </Stack>
      </SessionProvider>
    </SafeAreaProvider>
  );
}
