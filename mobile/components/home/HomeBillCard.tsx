import { Ionicons } from "@expo/vector-icons";
import { Pressable, StyleSheet, Text, View, type DimensionValue } from "react-native";
import type { DiscoverRequest } from "@/lib/discover";
import { isExampleBill } from "@/lib/examples";
import { billCategoryLabel, billWho, coveredPercent } from "@/lib/home";
import { formatNaira } from "@/lib/money";
import { radius, spacing, type as typeScale, usePalette } from "@/lib/theme";

interface HomeBillCardProps {
  request: DiscoverRequest;
  onPress: () => void;
}

/** A compact card for a bill the signed-in person follows; opens its details. */
export function HomeBillCard({ request, onPress }: HomeBillCardProps) {
  const palette = usePalette();
  const percent = coveredPercent(request);
  const who = billWho(request);
  const categoryLabel = billCategoryLabel(request);
  // Examples stand in when a feed would otherwise look empty, and are marked.
  const example = isExampleBill(request);

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${who}'s ${categoryLabel} bill, ${formatNaira(
        request.remainingKobo,
      )} still needed, ${percent}% covered. Open this bill.`}
      onPress={onPress}
      style={({ pressed }) => [
        styles.card,
        {
          backgroundColor: palette.surface,
          borderColor: palette.border,
          opacity: pressed ? 0.85 : 1,
        },
      ]}
    >
      <View style={[styles.avatar, { backgroundColor: palette.sage }]}>
        <Ionicons name="bookmark" size={16} color={palette.primary} />
      </View>

      <View style={styles.body}>
        <View style={styles.topRow}>
          <Text style={[styles.name, { color: palette.text }]} numberOfLines={1}>
            {who}
          </Text>
          <Text style={[styles.category, { color: palette.muted }]} numberOfLines={1}>
            {example ? `${categoryLabel} · Example` : categoryLabel}
          </Text>
        </View>

        <View style={[styles.track, { backgroundColor: palette.sage }]}>
          <View
            style={[
              styles.fill,
              { backgroundColor: palette.primary, width: `${percent}%` as DimensionValue },
            ]}
          />
        </View>

        <View style={styles.bottomRow}>
          <Text style={[styles.remaining, { color: palette.primary }]} numberOfLines={1}>
            {`${formatNaira(request.remainingKobo)} still needed`}
          </Text>
          <View style={styles.openRow}>
            <Text style={[styles.openText, { color: palette.muted }]}>{`${percent}%`}</Text>
            <Ionicons name="chevron-forward" size={16} color={palette.muted} />
          </View>
        </View>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    borderWidth: 1,
    borderRadius: radius.lg,
    padding: spacing.md,
  },
  avatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
  },
  body: { flex: 1, gap: 6 },
  topRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.sm,
  },
  name: { flex: 1, fontSize: typeScale.body, fontWeight: "700" },
  category: { fontSize: typeScale.tiny, fontWeight: "600" },
  track: { height: 6, borderRadius: 3, overflow: "hidden" },
  fill: { height: 6, borderRadius: 3 },
  bottomRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.sm,
  },
  remaining: { flex: 1, fontSize: typeScale.tiny, fontWeight: "700" },
  openRow: { flexDirection: "row", alignItems: "center", gap: 2 },
  openText: { fontSize: typeScale.tiny, fontWeight: "700" },
});
