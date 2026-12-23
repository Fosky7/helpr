import { StyleSheet, Text } from "react-native";
import { Screen } from "@/components/ui/Screen";
import { useSession } from "@/lib/session";
import { usePalette } from "@/lib/theme";

export default function HomeScreen() {
  const palette = usePalette();
  const { session } = useSession();
  return (
    <Screen>
      <Text accessibilityRole="header" style={[styles.title, { color: palette.text }]}>Helpr</Text>
      <Text style={[styles.body, { color: palette.muted }]}>Welcome to Helpr.</Text>
      {session?.user.email ? <Text style={[styles.body, { color: palette.text }]}>Signed in as {session.user.email}</Text> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  title: { fontSize: 28, fontWeight: "700" },
  body: { fontSize: 16, lineHeight: 23 },
});
