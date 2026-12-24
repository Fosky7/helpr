import { StyleSheet, Text, TextInput, View, type TextInputProps } from "react-native";
import { radius, spacing, usePalette } from "@/lib/theme";

export function TextField({ label, style, ...input }: TextInputProps & { label: string }) {
  const palette = usePalette();
  return (
    <View style={styles.group}>
      <Text style={[styles.label, { color: palette.text }]}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={palette.muted}
        style={[styles.input, { color: palette.text, borderColor: palette.border, backgroundColor: palette.surface }, style]}
        {...input}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  group: { gap: spacing.xs },
  label: { fontSize: 14, fontWeight: "600" },
  input: { minHeight: 48, borderWidth: 1, borderRadius: radius.md, paddingHorizontal: spacing.md, fontSize: 16 },
});
