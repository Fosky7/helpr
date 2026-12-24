import { Ionicons } from "@expo/vector-icons";
import { Pressable, StyleSheet, Text, View, type DimensionValue } from "react-native";
import { softShadow } from "@/lib/theme";
import { CATEGORY_LABELS, type DiscoverRequest } from "@/lib/discover";
import { formatNaira } from "@/lib/money";
import { radius, spacing, type as typeScale, usePalette } from "@/lib/theme";

interface CloserBillCardProps {
  request: DiscoverRequest;
  percent: number;
  onPress: () => void;
}

/** The open bill that is closest to being fully covered; opens its detail screen. */
export function CloserBillCard({ request, percent, onPress }: CloserBillCardProps) {
  const palette = usePalette();
  const safePercent = Math.min(100, Math.max(0, Math.round(percent)));
  const categoryLabel = CATEGORY_LABELS[request.category] ?? CATEGORY_LABELS.other;
  const who = request.requesterName ?? "Someone verified by Helpr";

  return (
    <View style={styles.wrap}>
      <Text style={[styles.sectionTitle, { color: palette.text }]}>Close to being paid</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${who}'s ${categoryLabel} bill — ${formatNaira(
          request.remainingKobo,
        )} still needed, ${safePercent}% covered. Open this bill.`}
        onPress={onPress}
        style={({ pressed }) => [
          styles.card,
          {
            backgroundColor: palette.surface,
            borderColor: palette.border,
            opacity: pressed ? 0.85 : 1,
          },
          softShadow,
        ]}
      >
        <View style={styles.topRow}>
          <View style={[styles.chip, { backgroundColor: palette.sage }]}>
            <Ionicons name="trending-up-outline" size={14} color={palette.primary} />
            <Text style={[styles.chipText, { color: palette.primary }]}>
              {`${safePercent}% covered`}
            </Text>
          </View>
          <Text style={[styles.category, { color: palette.muted }]}>{categoryLabel}</Text>
        </View>

        <Text style={[styles.name, { color: palette.text }]} numberOfLines={1}>
          {who}
        </Text>
        {request.providerName ? (
          <Text style={[styles.provider, { color: palette.muted }]} numberOfLines={1}>
            {request.providerName}
          </Text>
        ) : null}

        <View style={[styles.track, { backgroundColor: palette.sage }]}>
          <View
            style={[
              styles.fill,
              { backgroundColor: palette.primary, width: `${safePercent}%` as DimensionValue },
            ]}
          />
        </View>

        <View style={styles.bottomRow}>
          <View style={styles.bottomText}>
            <Text style={[styles.remaining, { color: palette.primary }]}>
              {formatNaira(request.remainingKobo)}
            </Text>
            <Text style={[styles.remainingLabel, { color: palette.muted }]}>still needed</Text>
          </View>
          <View style={styles.openRow}>
            <Text style={[styles.openText, { color: palette.primary }]}>View bill</Text>
            <Ionicons name="chevron-forward" size={16} color={palette.primary} />
          </View>
        </View>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.xs },
  sectionTitle: { fontSize: typeScale.heading, fontWeight: "700" },
  card: { borderWidth: 1, borderRadius: radius.lg, padding: spacing.md, gap: spacing.xs },
  topRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
    borderRadius: radius.sm,
  },
  chipText: { fontSize: 12, fontWeight: "700" },
  category: { fontSize: typeScale.tiny, fontWeight: "600" },
  name: { fontSize: typeScale.heading, fontWeight: "700" },
  provider: { fontSize: typeScale.small },
  track: { height: 8, borderRadius: 4, overflow: "hidden", marginTop: spacing.xs },
  fill: { height: 8, borderRadius: 4 },
  bottomRow: {
    flexDirection: "row",
    alignItems: "flex-end",
    justifyContent: "space-between",
    marginTop: spacing.xs,
  },
  bottomText: { gap: 0 },
  remaining: { fontSize: typeScale.body, fontWeight: "700" },
  remainingLabel: { fontSize: typeScale.tiny },
  openRow: { flexDirection: "row", alignItems: "center", gap: 2 },
  openText: { fontSize: typeScale.small, fontWeight: "700" },
});
