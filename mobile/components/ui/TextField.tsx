import { useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View, type TextInputProps } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { radius, spacing, usePalette } from "@/lib/theme";

export function TextField({ label, style, secureTextEntry, ...input }: TextInputProps & { label: string }) {
  const palette = usePalette();
  const [visible, setVisible] = useState(false);
  const isSecret = Boolean(secureTextEntry);
  return (
    <View style={styles.group}>
      <Text style={[styles.label, { color: palette.text }]}>{label}</Text>
      <View style={[styles.field, { borderColor: palette.border, backgroundColor: palette.surface }]}>
        <TextInput
          accessibilityLabel={label}
          placeholderTextColor={palette.muted}
          secureTextEntry={isSecret ? !visible : false}
          style={[styles.input, { color: palette.text }, style]}
          {...input}
        />
        {isSecret ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={visible ? "Hide password" : "Show password"}
            onPress={() => setVisible((current) => !current)}
            hitSlop={8}
            style={styles.toggle}
          >
            <Ionicons name={visible ? "eye-off-outline" : "eye-outline"} size={20} color={palette.muted} />
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  group: { gap: spacing.xs },
  label: { fontSize: 14, fontWeight: "600" },
  field: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 48,
    borderWidth: 1,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
  },
  input: { flex: 1, minHeight: 46, paddingVertical: 0, fontSize: 16 },
  toggle: { paddingLeft: spacing.sm, justifyContent: "center", alignItems: "center" },
});
