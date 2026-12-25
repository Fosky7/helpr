import { useCallback, useEffect, useState } from "react";
import { useRouter } from "expo-router";
import { FlatList, RefreshControl, StyleSheet, Text, View } from "react-native";
import { EmptyState } from "@/components/ui/EmptyState";
import { Notice } from "@/components/ui/Notice";
import { OfflineBanner } from "@/components/ui/OfflineBanner";
import { Screen } from "@/components/ui/Screen";
import { RequestCard } from "@/components/discover/RequestCard";
import { resultFeedback, tapFeedback } from "@/lib/device/haptics";
import {
  loadDiscoverFeed,
  toggleSavedRequest,
  watchBillActivity,
  type DiscoverRequest,
} from "@/lib/discover";
import { isExampleBillId } from "@/lib/examples";
import { billDetailRoute } from "@/lib/links";
import { setSavedInList, skipRequest } from "@/lib/requests";
import { useSession } from "@/lib/session";
import { radius, spacing, type as typeScale, usePalette } from "@/lib/theme";

export default function BillsScreen() {
  const palette = usePalette();
  const router = useRouter();
  const { session, accountsAvailable } = useSession();

  const [requests, setRequests] = useState<DiscoverRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedError, setFeedError] = useState<string | null>(null);
  const [saveBusyId, setSaveBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const result = await loadDiscoverFeed();
      if (result.status === "error" || result.error) {
        // A failed read is never an empty feed: drop stale rows so the reader
        // sees the load-failure panel with a retry, not old or empty content.
        setRequests([]);
        setFeedError(result.error ?? "We could not load the bills feed right now. Please try again.");
      } else {
        setFeedError(null);
        setRequests(result.requests);
      }
    } catch {
      setRequests([]);
      setFeedError("We could not load the bills feed right now. Please try again.");
    } finally {
      setLoading(false);
    }
  }, []);

  const viewerId = session?.user?.id ?? null;

  useEffect(() => {
    if (!accountsAvailable) {
      setLoading(false);
      return;
    }
    setLoading(true);
    void load();
  }, [accountsAvailable, viewerId, load]);

  // Live updates: an approval, a settled bill or a contribution elsewhere
  // moves the totals in this feed without the reader reopening the screen.
  useEffect(() => {
    if (!accountsAvailable) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const stop = watchBillActivity(() => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        void load();
      }, 700);
    });
    return () => {
      if (timer) clearTimeout(timer);
      stop();
    };
  }, [accountsAvailable, load]);

  async function refresh() {
    setRefreshing(true);
    setFeedError(null);
    await load();
    setRefreshing(false);
  }

  async function retry() {
    setFeedError(null);
    setLoading(true);
    await load();
  }

  function openBill(request: DiscoverRequest) {
    if (isExampleBillId(request.id)) {
      setError(
        "This is an example bill, shown so the feed is never empty. It is not a real request to open.",
      );
      return;
    }
    setError(null);
    router.push(billDetailRoute(request.id));
  }

  async function toggleSave(request: DiscoverRequest) {
    if (isExampleBillId(request.id)) {
      setError("Example bills cannot be saved. They are only here to show how Helpr works.");
      return;
    }
    if (!session) {
      router.push("/auth");
      return;
    }
    setSaveBusyId(request.id);
    const result = await toggleSavedRequest(request.id, !request.savedByMe);
    setSaveBusyId(null);
    resultFeedback(!result.error);
    if (result.error) {
      setError(result.error);
      return;
    }
    const nextSaved = !request.savedByMe;
    setError(null);
    setRequests((current) => setSavedInList(current, request.id, nextSaved));
  }

  function skip(request: DiscoverRequest) {
    tapFeedback();
    setRequests((current) => skipRequest(current, request.id).requests);
  }

  const header = (
    <View style={styles.header}>
      <Text accessibilityRole="header" style={[styles.title, { color: palette.text }]}>
        Bills
      </Text>
      <Text style={[styles.intro, { color: palette.muted }]}>
        Open bill requests waiting for help. Read each story before you give.
      </Text>
    </View>
  );

  if (!accountsAvailable) {
    return (
      <Screen>
        {header}
        <Notice text="This app has no backend yet. Open bill requests appear here once it is connected." />
      </Screen>
    );
  }

  return (
    <Screen scroll={false}>
      <FlatList
        data={requests}
        keyExtractor={(item) => item.id}
        contentContainerStyle={[styles.list, { backgroundColor: palette.background }]}
        ListHeaderComponent={
          <>
            {header}
            <OfflineBanner label="You are offline. The bills below may be out of date." />
            {error ? <Notice text={error} tone="error" /> : null}
            {loading ? <Notice text="Loading verified bills…" /> : null}
          </>
        }
        renderItem={({ item }) => (
          <RequestCard
            request={item}
            saveBusy={saveBusyId === item.id}
            swipeEnabled={!isExampleBillId(item.id)}
            onViewDetails={() => openBill(item)}
            onSupport={() => openBill(item)}
            onSkip={() => skip(item)}
            onToggleSave={() => void toggleSave(item)}
          />
        )}
        ItemSeparatorComponent={() => <View style={styles.separator} />}
        ListEmptyComponent={
          loading || refreshing ? undefined : feedError !== null ? (
            <View testID="bills-feed-error">
              <EmptyState
                icon="alert-circle-outline"
                tone="error"
                title="We could not load the bills feed"
                message={feedError}
                actionLabel="Try again"
                onAction={() => void retry()}
              />
            </View>
          ) : (
            <View style={[styles.emptyCard, { backgroundColor: palette.surface, borderColor: palette.border }]}>
              <EmptyState
                icon="receipt-outline"
                title="No open bills right now"
                message="Every approved bill has been fully funded or settled. Pull down to check again in a moment."
                actionLabel="Refresh"
                onAction={() => void refresh()}
              />
            </View>
          )
        }
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void refresh()}
            tintColor={palette.primary}
            colors={[palette.primary]}
          />
        }
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  list: { padding: spacing.md, gap: spacing.md, paddingBottom: spacing.xl },
  header: { gap: spacing.xs },
  title: { fontSize: typeScale.display, fontWeight: "700" },
  intro: { fontSize: typeScale.body, lineHeight: 22 },
  separator: { height: spacing.md },
  emptyCard: { borderWidth: 1, borderRadius: radius.lg, padding: spacing.md },
});
