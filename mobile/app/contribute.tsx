import { useRouter } from "expo-router";
import { StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Button } from "@/components/ui/Button";
import { Screen } from "@/components/ui/Screen";
import { tapFeedback } from "@/lib/device/haptics";
import { radius, spacing, type as typeScale, usePalette } from "@/lib/theme";

/** Doorway for the contribution flow, which arrives in a later module. */
export default function ContributeComingSoon() {
  const palette = usePalette();
  const router = useRouter();

  return (
    <Screen>
      <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
        <View style={[styles.iconWrap, { backgroundColor: palette.sage }]}>
          <Ionicons name="hand-left-outline" size={26} color={palette.primary} />
        </View>
        <Text accessibilityRole="header" style={[styles.title, { color: palette.text }]}>
          Giving is almost here
        </Text>
        <Text style={[styles.body, { color: palette.muted }]}>
          Payments through Helpr are being finished right now. You will be able to choose an amount
          and pay the bill issuer directly from this screen soon.
        </Text>
        <Button
          label="Back to Home"
          onPress={() => {
            tapFeedback();
            router.replace("/");
          }}
        />
        <Button
          label="Back to Discover"
          variant="secondary"
          onPress={() => {
            tapFeedback();
            router.replace("/discover");
          }}
        />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: {
    borderWidth: 1,
    borderRadius: radius.lg,
    padding: spacing.lg,
    gap: spacing.sm,
    alignItems: "flex-start",
  },
  iconWrap: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: spacing.xs,
  },
  title: { fontSize: typeScale.title, fontWeight: "700" },
  body: { fontSize: typeScale.body, lineHeight: 22, marginBottom: spacing.sm },
});
