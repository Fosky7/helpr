import { Link } from "expo-router";
import { StyleSheet, Text } from "react-native";
import { Screen } from "@/components/ui/Screen";
import { usePalette } from "@/lib/theme";

export default function NotFoundScreen() {
  const palette = usePalette();
  return (
    <Screen>
      <Text accessibilityRole="header" style={[styles.title, { color: palette.text }]}>This screen doesn't exist</Text>
      <Link href="/" style={[styles.link, { color: palette.primary }]}>Go to Home</Link>
    </Screen>
  );
}

const styles = StyleSheet.create({
  title: { fontSize: 22, fontWeight: "700" },
  link: { fontSize: 16, paddingVertical: 12 },
});
