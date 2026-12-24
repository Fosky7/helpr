import { useRouter } from "expo-router";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Button } from "@/components/ui/Button";
import { Screen } from "@/components/ui/Screen";
import { tapFeedback } from "@/lib/device/haptics";
import { markWelcomeHandled } from "@/lib/launch";
import { radius, softShadow, spacing, usePalette } from "@/lib/theme";

const STEPS = [
  {
    n: "1",
    title: "Share or find a bill",
    line: "Rent, school fees, a hospital bill — someone posts what they need help clearing.",
  },
  {
    n: "2",
    title: "Chip in what you can",
    line: "Small amounts add up. Every contribution is counted against that bill.",
  },
  {
    n: "3",
    title: "The bill gets paid",
    line: "Helpr sends the money to the payee and shows the receipt for everyone to see.",
  },
];

export default function WelcomeScreen() {
  const palette = usePalette();
  const router = useRouter();

  function createAccount() {
    markWelcomeHandled();
    router.push({ pathname: "/auth", params: { mode: "sign_up" } });
  }

  function signIn() {
    markWelcomeHandled();
    router.push({ pathname: "/auth", params: { mode: "sign_in" } });
  }

  function browseFirst() {
    markWelcomeHandled();
    router.replace("/(tabs)/bills");
  }

  return (
    <Screen>
      <View style={styles.brandRow}>
        <View style={[styles.emblem, { backgroundColor: palette.primary, borderColor: palette.gold }]}>
          <Text style={[styles.emblemText, { color: palette.onPrimary }]}>H</Text>
        </View>
        <Text accessibilityRole="header" style={[styles.brandName, { color: palette.text }]}>
          Helpr
        </Text>
      </View>

      <View style={[styles.hero, softShadow, { backgroundColor: palette.primary }]}>
        <Text style={[styles.heroKicker, { color: palette.onPrimary }]}>BILLS, CLEARED TOGETHER</Text>
        <Text style={[styles.heroTitle, { color: palette.onPrimary }]}>
          A little help can clear a big bill.
        </Text>
        <View style={[styles.heroRule, { backgroundColor: palette.gold }]} />
        <Text style={[styles.heroBody, { color: palette.onPrimary }]}>
          Helpr gathers people around real bills, so nobody has to carry a big one alone.
        </Text>
      </View>

      <View style={[styles.steps, softShadow, { backgroundColor: palette.surface, borderColor: palette.border }]}>
        <Text style={[styles.sectionTitle, { color: palette.text }]}>How it works</Text>
        {STEPS.map((step) => (
          <View key={step.n} style={styles.stepRow}>
            <View style={[styles.stepBadge, { backgroundColor: palette.sage }]}>
              <Text style={[styles.stepNumber, { color: palette.primary }]}>{step.n}</Text>
            </View>
            <View style={styles.stepText}>
              <Text style={[styles.stepTitle, { color: palette.text }]}>{step.title}</Text>
              <Text style={[styles.stepLine, { color: palette.muted }]}>{step.line}</Text>
            </View>
          </View>
        ))}
      </View>

      <View style={styles.actions}>
        <Button label="Create an account" onPress={createAccount} />
        <Button label="Sign in" variant="secondary" onPress={signIn} />
        <Pressable
          accessibilityRole="button"
          hitSlop={8}
          onPress={() => {
            tapFeedback();
            browseFirst();
          }}
          style={styles.browse}
        >
          <Text style={[styles.browseText, { color: palette.primary }]}>Browse bills first</Text>
        </Pressable>
      </View>

      <Text style={[styles.footNote, { color: palette.muted }]}>
        Browsing is open to everyone. Create an account whenever you are ready to post a bill or chip in.
      </Text>
    </Screen>
  );
}

const styles = StyleSheet.create({
  brandRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingTop: spacing.xs },
  emblem: {
    width: 40,
    height: 40,
    borderRadius: radius.md,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  emblemText: { fontSize: 20, fontWeight: "800", letterSpacing: 0.5 },
  brandName: { fontSize: 22, fontWeight: "800", letterSpacing: 0.6 },

  hero: { borderRadius: radius.xl, padding: spacing.lg, gap: spacing.sm },
  heroKicker: { fontSize: 11, fontWeight: "700", letterSpacing: 1.6, opacity: 0.75 },
  heroTitle: { fontSize: 30, lineHeight: 36, fontWeight: "800" },
  heroRule: { width: 48, height: 3, borderRadius: 2, marginVertical: spacing.xs },
  heroBody: { fontSize: 15, lineHeight: 22, opacity: 0.9 },

  steps: {
    borderRadius: radius.lg,
    borderWidth: 1,
    padding: spacing.md,
    gap: spacing.md,
  },
  sectionTitle: { fontSize: 17, fontWeight: "700" },
  stepRow: { flexDirection: "row", alignItems: "flex-start", gap: spacing.md },
  stepBadge: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
  },
  stepNumber: { fontSize: 15, fontWeight: "800" },
  stepText: { flex: 1, gap: 2 },
  stepTitle: { fontSize: 15, fontWeight: "700" },
  stepLine: { fontSize: 14, lineHeight: 20 },

  actions: { gap: spacing.sm },
  browse: { alignSelf: "center", paddingVertical: spacing.sm, paddingHorizontal: spacing.md },
  browseText: { fontSize: 15, fontWeight: "600" },

  footNote: { fontSize: 13, lineHeight: 19, textAlign: "center" },
});
