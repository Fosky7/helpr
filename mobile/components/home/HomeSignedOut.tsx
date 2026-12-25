import { Ionicons } from "@expo/vector-icons";
import { Pressable, StyleSheet, Text, View, type DimensionValue } from "react-native";
import { EmptyState } from "@/components/ui/EmptyState";
import { CATEGORY_LABELS, type DiscoverRequest } from "@/lib/discover";
import { fundingPercent, formatNaira } from "@/lib/money";
import { radius, spacing, type as typeScale, usePalette } from "@/lib/theme";

interface HomeSignedOutProps {
  needsHelp: DiscoverRequest[];
  loading: boolean;
  onJoin: () => void;
  onBrowse: () => void;
  onOpenBill: (id: string) => void;
  /** Opens the real bill request form (or sign-in first when signed out). */
  onSubmitBill: () => void;
}

/**
 * Signed-out Home: a short invitation to join, plus bills that still need help.
 * The Submit a bill action goes straight to the real form (or sign-in first)
 * through `onSubmitBill`. The shared check in `@/lib/backend` decides the
 * connection state, so no extra connection wording is rendered here.
 */
export function HomeSignedOut({
  needsHelp,
  loading,
  onJoin,
  onBrowse,
  onOpenBill,
  onSubmitBill,
}: HomeSignedOutProps) {
  const palette = usePalette();

  return (
    <View style={styles.wrap}>
      <EmptyState
        icon="hand-left-outline"
        title="Join Helpr and help pay a real bill"
        message="Every request here is checked by a person before it appears. Create a free account to give towards a bill, follow it, and see exactly where your money went."
        actionLabel="Join Helpr"
        onAction={onJoin}
        secondaryLabel="Browse all bills"
        onSecondary={onBrowse}
      />

      <Pressable
        testID="home-signed-out-submit-bill"
        accessibilityRole="button"
        accessibilityLabel="Submit a bill"
        accessibilityHint="Opens the Submit a bill form."
        onPress={onSubmitBill}
        style={({ pressed }) => [
          styles.submitAction,
          {
            backgroundColor: palette.surface,
            borderColor: palette.border,
            opacity: pressed ? 0.85 : 1,
          },
        ]}
      >
        <Ionicons name="add-circle-outline" size={18} color={palette.primary} />
        <Text style={[styles.submitActionText, { color: palette.primary }]}>Submit a bill</Text>
      </Pressable>

      <Text style={[styles.sectionTitle, { color: palette.text }]}>Bills that still need help</Text>

      {loading ? (
        <Text
          accessibilityLiveRegion="polite"
          style={[styles.loading, { color: palette.muted }]}
        >
          Loading open bills…
        </Text>
      ) : needsHelp.length === 0 ? (
        <Text style={[styles.loading, { color: palette.muted }]}>
          No open bills right now. Check back shortly — new verified requests appear here.
        </Text>
      ) : (
        needsHelp.map((request) => {
          const percent = Math.min(
            100,
            Math.max(0, Math.round(fundingPercent(request.fundedKobo, request.targetKobo))),
          );
          const categoryLabel = CATEGORY_LABELS[request.category] ?? CATEGORY_LABELS.other;
          const who = request.requesterName ?? "Someone verified by Helpr";
          return (
            <Pressable
              key={request.id}
              accessibilityRole="button"
              accessibilityLabel={`${who}'s ${categoryLabel} bill, ${formatNaira(
                request.remainingKobo,
              )} still needed. Open this bill.`}
              onPress={() => onOpenBill(request.id)}
              style={({ pressed }) => [
                styles.billCard,
                {
                  backgroundColor: palette.surface,
                  borderColor: palette.border,
                  opacity: pressed ? 0.85 : 1,
                },
              ]}
            >
              <View style={styles.billTop}>
                <Text style={[styles.billName, { color: palette.text }]} numberOfLines={1}>
                  {who}
                </Text>
                <Text style={[styles.billCategory, { color: palette.muted }]}>{categoryLabel}</Text>
              </View>
              {request.summary ? (
                <Text style={[styles.billSummary, { color: palette.muted }]} numberOfLines={2}>
                  {request.summary}
                </Text>
              ) : null}
              <View style={[styles.track, { backgroundColor: palette.sage }]}>
                <View
                  style={[
                    styles.fill,
                    { backgroundColor: palette.primary, width: `${percent}%` as DimensionValue },
                  ]}
                />
              </View>
              <View style={styles.billBottom}>
                <Text style={[styles.remaining, { color: palette.primary }]}>
                  {`${formatNaira(request.remainingKobo)} still needed`}
                </Text>
                <View style={styles.openRow}>
                  <Text style={[styles.openText, { color: palette.primary }]}>View</Text>
                  <Ionicons name="chevron-forward" size={16} color={palette.primary} />
                </View>
              </View>
            </Pressable>
          );
        })
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.sm },
  sectionTitle: { fontSize: typeScale.heading, fontWeight: "700", marginTop: spacing.xs },
  loading: { fontSize: typeScale.small, lineHeight: 20 },
  billCard: {
    borderWidth: 1,
    borderRadius: radius.lg,
    padding: spacing.md,
    gap: spacing.xs,
  },
  billTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  billName: { flex: 1, fontSize: typeScale.body, fontWeight: "700" },
  billCategory: { fontSize: typeScale.tiny, fontWeight: "600" },
  billSummary: { fontSize: typeScale.small, lineHeight: 20 },
  track: { height: 8, borderRadius: 4, overflow: "hidden", marginTop: spacing.xs },
  fill: { height: 8, borderRadius: 4 },
  billBottom: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: spacing.xs,
  },
  remaining: { fontSize: typeScale.small, fontWeight: "700" },
  openRow: { flexDirection: "row", alignItems: "center", gap: 2 },
  openText: { fontSize: typeScale.small, fontWeight: "700" },
  submitAction: {
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderWidth: 1,
    borderRadius: radius.md,
    paddingHorizontal: spacing.sm,
    paddingVertical: 8,
  },
  submitActionText: { fontSize: 14, fontWeight: "700" },
});
