import { Ionicons } from "@expo/vector-icons";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { radius, spacing, type as typeScale, usePalette } from "@/lib/theme";

interface HomeHeaderProps {
  name: string | null;
  subtitle: string;
  refreshing?: boolean;
  onRefresh?: () => void;
}

function greetingForHour(hour: number): string {
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

/** The warm Helpr greeting at the top of the Home tab. */
export function HomeHeader({ name, subtitle, refreshing, onRefresh }: HomeHeaderProps) {
  const palette = usePalette();
  const greeting = greetingForHour(new Date().getHours());
  const first =
    name && name.trim().length > 0 ? name.trim().split(/\s+/)[0] : null;
  const title = first ? `${greeting}, ${first}` : `${greeting}`;

  return (
    <View style={styles.wrap}>
      <View style={styles.topRow}>
        <View style={styles.brandRow}>
          <View style={[styles.brandDot, { backgroundColor: palette.primary }]} />
          <Text style={[styles.brand, { color: palette.primary }]}>Helpr</Text>
        </View>
        {onRefresh ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Refresh Home"
            hitSlop={10}
            onPress={onRefresh}
            style={[
              styles.refreshButton,
              { backgroundColor: palette.sage, borderColor: palette.border },
            ]}
          >
            <Ionicons
              name={refreshing ? "sync-outline" : "refresh-outline"}
              size={18}
              color={palette.primary}
            />
          </Pressable>
        ) : null}
      </View>

      <Text accessibilityRole="header" style={[styles.title, { color: palette.text }]}>
        {title}
      </Text>
      <Text style={[styles.subtitle, { color: palette.muted }]}>{subtitle}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.xs },
  topRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  brandRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  brandDot: { width: 8, height: 8, borderRadius: 4 },
  brand: { fontSize: 13, fontWeight: "700", letterSpacing: 1.2, textTransform: "uppercase" },
  refreshButton: {
    width: 36,
    height: 36,
    borderRadius: radius.lg,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  title: { fontSize: typeScale.display, fontWeight: "700", lineHeight: 36 },
  subtitle: { fontSize: typeScale.body, lineHeight: 22 },
});
