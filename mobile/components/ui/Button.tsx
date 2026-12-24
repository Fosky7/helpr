import { ActivityIndicator, Pressable, StyleSheet, Text } from "react-native";
import { tapFeedback } from "@/lib/device/haptics";
import { radius, spacing, usePalette } from "@/lib/theme";

interface Props {
  label: string;
  onPress: () => void;
  variant?: "primary" | "secondary";
  busy?: boolean;
  disabled?: boolean;
}

export function Button({ label, onPress, variant = "primary", busy = false, disabled = false }: Props) {
  const palette = usePalette();
  const primary = variant === "primary";
  const inactive = busy || disabled;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: inactive, busy }}
      disabled={inactive}
      onPress={() => { tapFeedback(); onPress(); }}
      style={({ pressed }) => [
        styles.base,
        { backgroundColor: primary ? palette.primary : palette.surface, borderColor: primary ? palette.primary : palette.border },
        (pressed || inactive) && styles.dimmed,
      ]}
    >
      {busy
        ? <ActivityIndicator color={primary ? palette.onPrimary : palette.text} />
        : <Text style={[styles.label, { color: primary ? palette.onPrimary : palette.text }]}>{label}</Text>}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: { minHeight: 48, borderRadius: radius.md, borderWidth: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.md },
  dimmed: { opacity: 0.6 },
  label: { fontSize: 16, fontWeight: "600" },
});
