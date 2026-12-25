import { useEffect, useState } from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import { Stack, router } from "expo-router";
import { Screen } from "@/components/ui/Screen";
import { isAdminRole, loadMyProfile, type MyProfile } from "@/lib/profile";
import { spacing, usePalette } from "@/lib/theme";

/**
 * Shared guard for every administrator screen. Admin rights come from the
 * signed-in account's role in `profiles` (enforced by the database as well),
 * so anyone else who reaches an admin URL is quietly turned back to Home
 * instead of the contents being shown.
 */
export default function AdminLayout() {
  const palette = usePalette();
  const [profile, setProfile] = useState<MyProfile | null>(null);
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    let active = true;
    void (async () => {
      const result = await loadMyProfile();
      if (!active) return;
      setProfile(result.profile);
      setChecking(false);
    })();
    return () => {
      active = false;
    };
  }, []);

  const allowed = isAdminRole(profile?.role);

  useEffect(() => {
    if (checking || allowed) return;
    router.replace("/(tabs)");
  }, [checking, allowed]);

  if (checking || !allowed) {
    return (
      <Screen title="Administration" back>
        <View style={styles.centered}>
          <ActivityIndicator color={palette.primary} />
          <Text style={[styles.muted, { color: palette.muted }]}>
            {checking ? "Checking your access…" : "Turning you back…"}
          </Text>
        </View>
      </Screen>
    );
  }

  return <Stack screenOptions={{ headerShown: false }} />;
}

const styles = StyleSheet.create({
  centered: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: spacing.lg,
    gap: spacing.sm,
  },
  muted: { fontSize: 13, lineHeight: 19, textAlign: "center" },
});
