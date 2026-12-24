import { Ionicons } from "@expo/vector-icons";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { tapFeedback } from "@/lib/device/haptics";
import { radius, spacing, usePalette } from "@/lib/theme";

type IconName = keyof typeof Ionicons.glyphMap;

export interface EmptyStateProps {
  /** Headline: what this screen is empty of. */
  title: string;
  /** One calm sentence explaining what to do next. */
  message: string;
  icon?: IconName;
  /**
   * "empty" is a successful read with zero rows; "error" is a failed read the
   * reader can retry. The two must stay visually and semantically distinct.
   */
  tone?: "empty" | "error";
  /** Optional primary action. */
  actionLabel?: string;
  onAction?: () => void;
  /** Optional quieter secondary action. */
  secondaryLabel?: string;
  onSecondary?: () => void;
  /** Stable handle for a screen that renders this panel. */
  testID?: string;
}

/**
 * A dignified empty or error panel used across Discover, Saved, Activity,
 * My Bills and the administrator screens. It explains the situation plainly
 * and, where there is one, offers the next step.
 */
export function EmptyState({
  title,
  message,
  icon,
  tone = "empty",
  actionLabel,
  onAction,
  secondaryLabel,
  onSecondary,
  testID,
}: EmptyStateProps) {
  const palette = usePalette();
  const isError = tone === "error";
  const resolvedIcon: IconName = icon ?? (isError ? "alert-circle-outline" : "leaf-outline");
  const accent = isError ? palette.danger : palette.muted;

  function handlePrimary() {
    tapFeedback();
    onAction?.();
  }

  function handleSecondary() {
    tapFeedback();
    onSecondary?.();
  }

  return (
    <View
      testID={testID}
      accessibilityRole={isError ? "alert" : undefined}
      style={[
        styles.wrap,
        { backgroundColor: palette.surface, borderColor: isError ? accent : palette.border },
      ]}
    >
      <View
        style={[
          styles.iconRing,
          { backgroundColor: palette.background, borderColor: isError ? accent : palette.border },
        ]}
      >
        <Ionicons name={resolvedIcon} size={28} color={accent} />
      </View>
      <Text
        accessibilityRole="header"
        style={[styles.title, { color: isError ? palette.danger : palette.text }]}
      >
        {title}
      </Text>
      <Text style={[styles.message, { color: isError ? palette.danger : palette.muted }]}>
        {message}
      </Text>

      {actionLabel && onAction ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={actionLabel}
          onPress={handlePrimary}
          style={({ pressed }) => [
            styles.primary,
            { backgroundColor: palette.primary },
            pressed && styles.pressed,
          ]}
        >
          <Text style={[styles.primaryText, { color: palette.onPrimary }]}>{actionLabel}</Text>
        </Pressable>
      ) : null}

      {secondaryLabel && onSecondary ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={secondaryLabel}
          hitSlop={8}
          onPress={handleSecondary}
          style={({ pressed }) => [styles.secondary, pressed && styles.pressed]}
        >
          <Text style={[styles.secondaryText, { color: palette.primary }]}>{secondaryLabel}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    alignItems: "center",
    borderRadius: radius.lg,
    borderWidth: 1,
    paddingVertical: spacing.xl,
    paddingHorizontal: spacing.lg,
    gap: spacing.sm,
  },
  iconRing: {
    width: 64,
    height: 64,
    borderRadius: 32,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: spacing.xs,
  },
  title: { fontSize: 19, fontWeight: "700", textAlign: "center" },
  message: { fontSize: 15, lineHeight: 22, textAlign: "center" },
  primary: {
    marginTop: spacing.sm,
    minHeight: 48,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.md,
    alignItems: "center",
    justifyContent: "center",
  },
  primaryText: { fontSize: 15, fontWeight: "600" },
  secondary: { paddingVertical: spacing.xs, paddingHorizontal: spacing.sm },
  secondaryText: { fontSize: 15, fontWeight: "600" },
  pressed: { opacity: 0.7 },
});
