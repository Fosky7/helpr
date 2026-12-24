import { useRouter } from "expo-router";
import { StyleSheet, Text, View } from "react-native";
import { EmptyState } from "@/components/ui/EmptyState";
import { Screen } from "@/components/ui/Screen";
import { spacing, usePalette } from "@/lib/theme";

/** A calm dead end: explains plainly that the link led nowhere and offers a way back. */
export default function NotFoundScreen() {
  const palette = usePalette();
  const router = useRouter();
  return (
    <Screen>
      <View style={styles.head}>
        <Text accessibilityRole="header" style={[styles.title, { color: palette.text }]}>
          Page not found
        </Text>
        <Text style={[styles.tagline, { color: palette.muted }]}>A little help can clear a big bill.</Text>
      </View>
      <EmptyState
        icon="compass-outline"
        title="This screen doesn't exist"
        message="The link may have expired, or the page moved. Head back to Home to pick up where you left off."
        actionLabel="Go to Home"
        onAction={() => router.replace("/")}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  head: { gap: spacing.xs },
  title: { fontSize: 26, fontWeight: "700" },
  tagline: { fontSize: 15, lineHeight: 21 },
});
