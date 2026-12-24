import { StyleSheet, Text } from "react-native";
import { Screen } from "@/components/ui/Screen";
import { spacing, type as typeScale, usePalette } from "@/lib/theme";

export default function SavedScreen() {
  const palette = usePalette();
  return (
    <Screen>
      <Text accessibilityRole="header" style={[styles.title, { color: palette.text }]}>
        Saved
      </Text>
      <Text style={[styles.body, { color: palette.muted }]}>
        Requests you save for later appear here.
      </Text>
    </Screen>
  );
}

const styles = StyleSheet.create({
  title: { fontSize: typeScale.title, fontWeight: "700", marginBottom: spacing.sm },
  body: { fontSize: typeScale.body, lineHeight: 22 },
});
