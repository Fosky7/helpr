import { Ionicons } from "@expo/vector-icons";
import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { checkConnection, useIsOffline } from "@/lib/network";
import { radius, spacing, usePalette } from "@/lib/theme";

/**
 * A slim, calm banner shown while the phone has no connection. It never blocks
 * the screen — saved content stays readable — and offers a manual retry.
 */
export function OfflineBanner({ label }: { label?: string }) {
  const palette = usePalette();
  const [checking, setChecking] = useState(false);
  // Only a confirmed loss of connectivity shows the banner. A refused read
  // (permission or database error) never counts as being offline, and a missing
  // or unreachable backend configuration is never reported here — this banner
  // is strictly about the phone's network.
  const offline = useIsOffline();

  if (!offline) return null;

  const recheck = async () => {
    if (checking) return;
    setChecking(true);
    try {
      await checkConnection(true);
    } finally {
      setChecking(false);
    }
  };

  return (
    <View
      accessibilityRole="alert"
      accessibilityLabel="You are offline"
      style={[styles.banner, { backgroundColor: palette.surface, borderColor: palette.border }]}
    >
      <Ionicons name="cloud-offline-outline" size={18} color={palette.muted} />
      <Text style={[styles.text, { color: palette.muted }]} numberOfLines={2}>
        {label ?? "You are offline. Check your connection and try again."}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Check connection again"
        accessibilityState={{ disabled: checking }}
        disabled={checking}
        hitSlop={10}
        onPress={() => void recheck()}
        style={({ pressed }) => [styles.retry, pressed && styles.pressed]}
      >
        <Text style={[styles.retryText, { color: palette.primary }]}>
          {checking ? "Checking…" : "Retry"}
        </Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
  },
  text: { flex: 1, fontSize: 13, lineHeight: 19 },
  retry: { paddingVertical: spacing.xs, paddingHorizontal: spacing.sm },
  retryText: { fontSize: 13, fontWeight: "700" },
  pressed: { opacity: 0.7 },
});
