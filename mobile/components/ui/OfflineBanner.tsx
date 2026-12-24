import { Ionicons } from "@expo/vector-icons";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { checkConnection, useNetworkStatus } from "@/lib/network";
import { radius, spacing, usePalette } from "@/lib/theme";

/**
 * A slim, calm banner shown while the phone has no connection. It never blocks
 * the screen — saved content stays readable — and offers a manual retry.
 */
export function OfflineBanner({ label }: { label?: string }) {
  const palette = usePalette();
  const status = useNetworkStatus();

  if (status !== "offline") return null;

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
        hitSlop={10}
        onPress={() => void checkConnection()}
        style={({ pressed }) => [styles.retry, pressed && styles.pressed]}
      >
        <Text style={[styles.retryText, { color: palette.primary }]}>Retry</Text>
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
