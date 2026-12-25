import { useRef, type ComponentProps } from "react";
import {
  Animated,
  Image,
  PanResponder,
  Pressable,
  StyleSheet,
  Text,
  View,
  type DimensionValue,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { CATEGORY_ICONS, type DiscoverRequest } from "@/lib/discover";
import { isExampleBill, isExampleBillId } from "@/lib/examples";
import { cardViewFor } from "@/lib/requests";
import { resultFeedback, tapFeedback } from "@/lib/device/haptics";
import { radius, spacing, usePalette } from "@/lib/theme";

type IconName = ComponentProps<typeof Ionicons>["name"];

/** How far a card must travel before the gesture counts as a swipe. */
const SWIPE_THRESHOLD = 90;
/** Off-screen travel when a card is released as a swipe. */
const SWIPE_OUT = 420;

export interface RequestCardProps {
  request: DiscoverRequest;
  /** Opens the complete request details. */
  onViewDetails: () => void;
  /** Swipe right: express interest and open the contribution panel. */
  onSupport: () => void;
  /** Swipe left: skip and show the next eligible request. */
  onSkip: () => void;
  /** Bookmark / unbookmark the request. */
  onToggleSave: () => void;
  saveBusy?: boolean;
  /** Turned off e.g. while the contribution panel is open. */
  swipeEnabled?: boolean;
}

/**
 * One verified bill request, presented as a premium mobile card on Discover
 * and Saved. Swiping right only expresses an intention to help — it never
 * charges the donor, who always chooses the amount afterwards.
 */
export function RequestCard({
  request,
  onViewDetails,
  onSupport,
  onSkip,
  onToggleSave,
  saveBusy = false,
  swipeEnabled = true,
}: RequestCardProps) {
  const palette = usePalette();
  const view = cardViewFor(request);
  // Clearly-marked examples stand in when a feed would otherwise look empty.
  const example = isExampleBill(request);
  // A client-side fallback example has no backend id, so it cannot be opened.
  const placeholderExample = isExampleBillId(request.id);
  const canSwipe = swipeEnabled && !placeholderExample;

  const translateX = useRef(new Animated.Value(0)).current;

  // PanResponder is created once, so it reads the latest callbacks and flags
  // through a ref instead of closing over the first render's values.
  const latest = useRef({ onSupport, onSkip, swipeEnabled: canSwipe });
  latest.current = { onSupport, onSkip, swipeEnabled: canSwipe };

  const responder = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_event, gesture) =>
        latest.current.swipeEnabled &&
        Math.abs(gesture.dx) > 12 &&
        Math.abs(gesture.dx) > Math.abs(gesture.dy),
      onPanResponderMove: (_event, gesture) => {
        translateX.setValue(gesture.dx);
      },
      onPanResponderRelease: (_event, gesture) => {
        if (gesture.dx >= SWIPE_THRESHOLD) {
          Animated.timing(translateX, {
            toValue: SWIPE_OUT,
            duration: 180,
            useNativeDriver: true,
          }).start(() => {
            translateX.setValue(0);
            resultFeedback(true);
            latest.current.onSupport();
          });
        } else if (gesture.dx <= -SWIPE_THRESHOLD) {
          Animated.timing(translateX, {
            toValue: -SWIPE_OUT,
            duration: 180,
            useNativeDriver: true,
          }).start(() => {
            translateX.setValue(0);
            latest.current.onSkip();
          });
        } else {
          Animated.spring(translateX, {
            toValue: 0,
            useNativeDriver: true,
          }).start();
        }
      },
      onPanResponderTerminate: () => {
        Animated.spring(translateX, {
          toValue: 0,
          useNativeDriver: true,
        }).start();
      },
    }),
  ).current;

  const rotate = translateX.interpolate({
    inputRange: [-SWIPE_OUT, 0, SWIPE_OUT],
    outputRange: ["-4deg", "0deg", "4deg"],
  });
  const supportOpacity = translateX.interpolate({
    inputRange: [0, SWIPE_THRESHOLD],
    outputRange: [0, 1],
    extrapolate: "clamp",
  });
  const skipOpacity = translateX.interpolate({
    inputRange: [-SWIPE_THRESHOLD, 0],
    outputRange: [1, 0],
    extrapolate: "clamp",
  });

  const providerLine = [view.providerName, view.state]
    .filter((part): part is string => Boolean(part && part.trim().length > 0))
    .join(" · ");
  const metaLine = [providerLine.length > 0 ? providerLine : null, view.dueLabel ?? view.submittedLabel]
    .filter((part): part is string => Boolean(part))
    .join(" · ");

  const categoryIcon = (CATEGORY_ICONS[view.category] ?? CATEGORY_ICONS.other) as IconName;

  return (
    <Animated.View
      style={[styles.wrapper, { transform: [{ translateX }, { rotate }] }]}
      {...responder.panHandlers}
    >
      <View
        style={[
          styles.card,
          { backgroundColor: palette.surface, borderColor: palette.border },
        ]}
      >
        <View style={styles.overlayLayer} pointerEvents="none">
          <Animated.View
            style={[
              styles.overlayBadge,
              styles.supportBadge,
              { backgroundColor: palette.primary, opacity: supportOpacity },
            ]}
          >
            <Text style={[styles.overlayText, { color: palette.onPrimary }]}>Support</Text>
          </Animated.View>
          <Animated.View
            style={[
              styles.overlayBadge,
              styles.skipBadge,
              { backgroundColor: palette.surface, borderColor: palette.muted, opacity: skipOpacity },
            ]}
          >
            <Text style={[styles.overlayText, { color: palette.muted }]}>Skip</Text>
          </Animated.View>
        </View>

        <View style={styles.headerRow}>
          {view.avatarUrl ? (
            <Image
              source={{ uri: view.avatarUrl }}
              style={[styles.avatar, { backgroundColor: palette.sage }]}
              accessibilityLabel={`${view.displayName}'s profile photo`}
            />
          ) : (
            <View
              style={[styles.avatar, styles.avatarFallback, { backgroundColor: palette.sage }]}
              accessibilityLabel={`${view.displayName}`}
            >
              <Text style={[styles.avatarText, { color: palette.primary }]}>{view.initials}</Text>
            </View>
          )}
          <View style={styles.headerText}>
            <Text style={[styles.name, { color: palette.text }]} numberOfLines={1}>
              {view.displayName}
            </Text>
            {metaLine.length > 0 ? (
              <Text style={[styles.meta, { color: palette.muted }]} numberOfLines={1}>
                {metaLine}
              </Text>
            ) : null}
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              view.savedByMe ? "Remove from saved requests" : "Save this request for later"
            }
            accessibilityState={{ selected: view.savedByMe, busy: saveBusy }}
            disabled={saveBusy}
            hitSlop={10}
            onPress={() => {
              tapFeedback();
              onToggleSave();
            }}
            style={styles.saveButton}
          >
            <Ionicons
              name={view.savedByMe ? "bookmark" : "bookmark-outline"}
              size={22}
              color={view.savedByMe ? palette.primary : palette.muted}
            />
          </Pressable>
        </View>

        <View style={styles.chipRow}>
          <View style={[styles.chip, { backgroundColor: palette.sage }]}>
            <Ionicons name={categoryIcon} size={14} color={palette.primary} />
            <Text style={[styles.chipText, { color: palette.primary }]}>{view.categoryLabel}</Text>
          </View>
          <View
            style={[
              styles.chip,
              styles.outlineChip,
              { backgroundColor: palette.background, borderColor: palette.border },
            ]}
          >
            <Ionicons
              name={view.verified ? "shield-checkmark" : "time-outline"}
              size={14}
              color={view.verified ? palette.primary : palette.muted}
            />
            <Text style={[styles.chipText, { color: view.verified ? palette.primary : palette.muted }]}>
              {view.verificationLabel}
            </Text>
          </View>
          {example ? (
            <View
              style={[
                styles.chip,
                styles.outlineChip,
                { backgroundColor: palette.background, borderColor: palette.muted },
              ]}
            >
              <Ionicons name="information-circle-outline" size={14} color={palette.muted} />
              <Text style={[styles.chipText, { color: palette.muted }]}>Example</Text>
            </View>
          ) : null}
        </View>

        <Text style={[styles.summary, { color: palette.text }]} numberOfLines={4}>
          {view.summary && view.summary.trim().length > 0
            ? view.summary
            : view.providerName
              ? `Help with a ${view.categoryLabel.toLowerCase()} bill from ${view.providerName}.`
              : "Help with an essential bill."}
        </Text>

        <View style={styles.amountRow}>
          <View style={styles.amountCell}>
            <Text style={[styles.amountLabel, { color: palette.muted }]}>Bill total</Text>
            <Text style={[styles.amountValue, { color: palette.text }]}>{view.targetLabel}</Text>
          </View>
          <View style={styles.amountCell}>
            <Text style={[styles.amountLabel, { color: palette.muted }]}>Given so far</Text>
            <Text style={[styles.amountValue, { color: palette.text }]}>{view.fundedLabel}</Text>
          </View>
          <View style={styles.amountCell}>
            <Text style={[styles.amountLabel, { color: palette.muted }]}>Still needed</Text>
            <Text style={[styles.amountValue, { color: palette.primary }]}>
              {view.remainingLabel}
            </Text>
          </View>
        </View>

        <View style={[styles.progressTrack, { backgroundColor: palette.sage }]}>
          <View
            style={[
              styles.progressFill,
              {
                backgroundColor: palette.primary,
                width: `${view.percent}%` as DimensionValue,
              },
            ]}
          />
        </View>

        <View style={styles.footerRow}>
          <Text style={[styles.footerNote, { color: palette.muted }]} numberOfLines={2}>
            {placeholderExample
              ? "Example bill — not a real request."
              : view.canHelp
                ? "Swipe right to offer support · swipe left to skip"
                : view.statusLabel}
          </Text>
          {placeholderExample ? null : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`View details for ${view.displayName}'s request`}
              hitSlop={8}
              onPress={() => {
                tapFeedback();
                onViewDetails();
              }}
              style={[styles.detailsButton, { borderColor: palette.primary }]}
            >
              <Text style={[styles.detailsText, { color: palette.primary }]}>View details</Text>
            </Pressable>
          )}
        </View>

        {view.canHelp && !placeholderExample ? (
          <Text style={[styles.swipeHint, { color: palette.muted }]}>
            Swiping right never charges you — you choose the amount first.
          </Text>
        ) : null}
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrapper: { width: "100%" },
  card: {
    borderRadius: radius.lg,
    borderWidth: 1,
    padding: spacing.md,
    gap: spacing.sm,
    shadowColor: "#0B3328",
    shadowOpacity: 0.08,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
    elevation: 3,
  },
  overlayLayer: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 2,
  },
  overlayBadge: {
    position: "absolute",
    top: spacing.md,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    borderRadius: radius.sm,
    borderWidth: 1,
  },
  supportBadge: { right: spacing.md },
  skipBadge: { left: spacing.md },
  overlayText: { fontSize: 13, fontWeight: "700", letterSpacing: 0.4 },
  headerRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  avatar: { width: 44, height: 44, borderRadius: 22 },
  avatarFallback: { alignItems: "center", justifyContent: "center" },
  avatarText: { fontSize: 16, fontWeight: "700" },
  headerText: { flex: 1, gap: 2 },
  name: { fontSize: 17, fontWeight: "700" },
  meta: { fontSize: 13 },
  saveButton: { padding: spacing.xs },
  chipRow: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
    borderRadius: radius.sm,
  },
  outlineChip: { borderWidth: 1 },
  chipText: { fontSize: 12, fontWeight: "600" },
  summary: { fontSize: 15, lineHeight: 22 },
  amountRow: { flexDirection: "row", gap: spacing.sm },
  amountCell: { flex: 1, gap: 2 },
  amountLabel: { fontSize: 12 },
  amountValue: { fontSize: 15, fontWeight: "700" },
  progressTrack: { height: 8, borderRadius: 4, overflow: "hidden" },
  progressFill: { height: 8, borderRadius: 4 },
  footerRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  footerNote: { flex: 1, fontSize: 12, lineHeight: 17 },
  detailsButton: {
    borderWidth: 1,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  detailsText: { fontSize: 14, fontWeight: "600" },
  swipeHint: { fontSize: 12, lineHeight: 17 },
});
