import { Pressable, StyleSheet, Text, View } from "react-native";
import { tapFeedback } from "@/lib/device/haptics";
import { radius, spacing, usePalette } from "@/lib/theme";

/**
 * A short message box: information by default, or an error. An error notice can
 * carry a retry action so a failed read is never a dead end.
 *
 * It only renders the message a caller passes in, so every screen states its
 * real state through `@/lib/backend` instead of a shared placeholder.
 */
export function Notice({
  text,
  tone = "info",
  actionLabel,
  onAction,
}: {
  text: string;
  tone?: "info" | "error";
  /** Optional retry action rendered inside the notice. */
  actionLabel?: string;
  onAction?: () => void;
}) {
  const palette = usePalette();
  const message = text.trim();
  // An empty message renders nothing instead of an empty box.
  if (message.length === 0) return null;
  const color = tone === "error" ? palette.danger : palette.muted;
  return (
    <View
      accessibilityRole={tone === "error" ? "alert" : "text"}
      style={[styles.box, { borderColor: color, backgroundColor: palette.surface }]}
    >
      <Text style={[styles.text, { color }]}>{message}</Text>
      {actionLabel && onAction ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={actionLabel}
          hitSlop={8}
          onPress={() => {
            tapFeedback();
            onAction();
          }}
          style={({ pressed }) => [styles.action, pressed && styles.pressed]}
        >
          <Text style={[styles.actionText, { color: palette.primary }]}>{actionLabel}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { borderWidth: 1, borderRadius: radius.lg, padding: spacing.md, gap: spacing.xs },
  text: { fontSize: 15, lineHeight: 21 },
  action: { alignSelf: "flex-start", paddingVertical: spacing.xs },
  actionText: { fontSize: 15, fontWeight: "700" },
  pressed: { opacity: 0.7 },
});
