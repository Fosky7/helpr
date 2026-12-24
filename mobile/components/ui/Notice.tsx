import { StyleSheet, Text, View } from "react-native";
import { radius, spacing, usePalette } from "@/lib/theme";

/** A short message box: information by default, or an error. */
export function Notice({ text, tone = "info" }: { text: string; tone?: "info" | "error" }) {
  const palette = usePalette();
  const color = tone === "error" ? palette.danger : palette.muted;
  return (
    <View accessibilityRole={tone === "error" ? "alert" : "text"} style={[styles.box, { borderColor: color, backgroundColor: palette.surface }]}>
      <Text style={[styles.text, { color }]}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { borderWidth: 1, borderRadius: radius.md, padding: spacing.md },
  text: { fontSize: 15, lineHeight: 21 },
});
