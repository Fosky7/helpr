import { useCallback, useEffect, useState } from "react";
import { useRouter } from "expo-router";
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { EmptyState } from "@/components/ui/EmptyState";
import { Notice } from "@/components/ui/Notice";
import { OfflineBanner } from "@/components/ui/OfflineBanner";
import { Screen } from "@/components/ui/Screen";
import {
  contributionAmountSummary,
  contributionStatusLabel,
  contributionStatusTone,
  formatActivityDate,
  loadActivity,
  type ActivityContribution,
} from "@/lib/activity";
import { tapFeedback } from "@/lib/device/haptics";
import { APP_ROUTES, billDetailRoute } from "@/lib/links";
import { useSession } from "@/lib/session";
import { radius, spacing, type as typeScale, usePalette } from "@/lib/theme";

export default function ActivityScreen() {
  const palette = usePalette();
  const router = useRouter();
  const { session, loading: sessionLoading, accountsAvailable } = useSession();

  const [items, setItems] = useState<ActivityContribution[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [signedOut, setSignedOut] = useState(false);

  const viewerId = session?.user?.id ?? null;

  const load = useCallback(async () => {
    try {
      const result = await loadActivity();
      if (result.state === "signed-out") {
        setItems([]);
        setError(null);
        setSignedOut(true);
        return;
      }
      if (result.state === "error") {
        setItems([]);
        setSignedOut(false);
        setError(result.error ?? "We could not load your activity right now. Please try again.");
        return;
      }
      setSignedOut(false);
      setError(null);
      setItems(result.items);
    } catch {
      setItems([]);
      setSignedOut(false);
      setError("We could not load your activity right now. Please try again.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (sessionLoading) return;
    if (!accountsAvailable || !viewerId) {
      setLoading(false);
      setSignedOut(true);
      setItems([]);
      setError(null);
      return;
    }
    setLoading(true);
    setError(null);
    void load();
  }, [accountsAvailable, viewerId, sessionLoading, load]);

  async function refresh() {
    setRefreshing(true);
    setError(null);
    await load();
    setRefreshing(false);
  }

  async function retry() {
    setError(null);
    setLoading(true);
    await load();
  }

  const heading = (
    <View style={styles.header}>
      <Text accessibilityRole="header" style={[styles.title, { color: palette.text }]}>
        Activity
      </Text>
      <Text style={[styles.intro, { color: palette.muted }]}>
        Your contributions and their statuses appear here.
      </Text>
    </View>
  );

  if (!accountsAvailable) {
    return (
      <Screen>
        {heading}
        <Notice text="This app has no backend yet. Your contributions appear here once it is connected." />
      </Screen>
    );
  }

  if (loading || sessionLoading) {
    return (
      <Screen scroll={false}>
        <ScrollView contentContainerStyle={styles.content}>
          {heading}
          <View testID="activity-loading" style={styles.loading}>
            <ActivityIndicator color={palette.primary} />
            <Text style={[styles.loadingText, { color: palette.muted }]}>
              Loading your contributions…
            </Text>
          </View>
        </ScrollView>
      </Screen>
    );
  }

  return (
    <Screen scroll={false}>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void refresh()}
            tintColor={palette.primary}
            colors={[palette.primary]}
          />
        }
      >
        {heading}
        <OfflineBanner label="You are offline. Your activity may be out of date." />

        {signedOut ? (
          <EmptyState
            testID="activity-signed-out"
            icon="log-in-outline"
            title="Sign in to see your activity"
            message="Join Helpr or sign in so your contributions and their statuses can appear here."
            actionLabel="Sign in"
            onAction={() => router.push(APP_ROUTES.auth)}
            secondaryLabel="Join Helpr"
            onSecondary={() => router.push(APP_ROUTES.auth)}
          />
        ) : error ? (
          <View testID="activity-error">
            <EmptyState
              icon="alert-circle-outline"
              tone="error"
              title="We could not load your activity"
              message={error}
              actionLabel="Retry"
              onAction={() => void retry()}
            />
          </View>
        ) : items.length === 0 ? (
          <EmptyState
            testID="activity-empty"
            icon="leaf-outline"
            title="No contributions yet"
            message="Your contributions and their statuses appear here."
            actionLabel="Discover bills"
            onAction={() => router.push(APP_ROUTES.discover)}
            secondaryLabel="Submit a bill"
            onSecondary={() => router.push(APP_ROUTES.bills)}
          />
        ) : (
          <View style={styles.list}>
            {items.map((item) => {
              const statusLabel = contributionStatusLabel(item.status);
              const tone = contributionStatusTone(item.status);
              const toneColor =
                tone === "positive"
                  ? palette.primary
                  : tone === "negative"
                    ? palette.danger
                    : tone === "pending"
                      ? palette.gold
                      : palette.muted;
              const billTitle = item.billTitle ?? "Bill request";
              const amount = contributionAmountSummary(item);
              const date = formatActivityDate(item.createdAt);

              function openBill() {
                tapFeedback();
                router.push(billDetailRoute(item.billRequestId));
              }

              return (
                <Pressable
                  key={item.id}
                  accessibilityRole="button"
                  accessibilityLabel={`${billTitle}, ${amount}, ${date}, ${statusLabel}`}
                  onPress={openBill}
                  style={({ pressed }) => [
                    styles.card,
                    { backgroundColor: palette.surface, borderColor: palette.border },
                    pressed && styles.pressed,
                  ]}
                >
                  <View style={styles.rowTop}>
                    <Text style={[styles.rowTitle, { color: palette.text }]} numberOfLines={2}>
                      {billTitle}
                    </Text>
                    <Ionicons name="chevron-forward" size={18} color={palette.muted} />
                  </View>

                  <Text style={[styles.rowAmount, { color: palette.text }]}>{amount}</Text>

                  <Text style={[styles.rowMeta, { color: palette.muted }]}>{date}</Text>

                  <View
                    style={[
                      styles.statusChip,
                      { backgroundColor: palette.background, borderColor: palette.border },
                    ]}
                  >
                    <View style={[styles.statusDot, { backgroundColor: toneColor }]} />
                    <Text style={[styles.statusText, { color: toneColor }]}>{statusLabel}</Text>
                  </View>
                </Pressable>
              );
            })}
          </View>
        )}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { padding: spacing.md, gap: spacing.md, paddingBottom: spacing.xl },
  header: { gap: spacing.xs },
  title: { fontSize: typeScale.display, fontWeight: "700" },
  intro: { fontSize: typeScale.body, lineHeight: 22 },
  loading: { alignItems: "center", gap: spacing.sm, paddingVertical: spacing.xl },
  loadingText: { fontSize: typeScale.body },
  list: { gap: spacing.md },
  card: { borderWidth: 1, borderRadius: radius.lg, padding: spacing.md, gap: spacing.xs },
  pressed: { opacity: 0.75 },
  rowTop: { flexDirection: "row", alignItems: "flex-start", gap: spacing.sm },
  rowTitle: { flex: 1, fontSize: 17, fontWeight: "700" },
  rowAmount: { fontSize: 16, fontWeight: "600" },
  rowMeta: { fontSize: 14 },
  statusChip: {
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderWidth: 1,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
    marginTop: spacing.xs,
  },
  statusDot: { width: 8, height: 8, borderRadius: 4 },
  statusText: { fontSize: 13, fontWeight: "600" },
});
