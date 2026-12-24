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
        <Stack
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: palette.background },
          }}
        />
      </SessionProvider>
    </SafeAreaProvider>
  );
}
