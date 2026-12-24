import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "expo-router";
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import { EmptyState } from "@/components/ui/EmptyState";
import { Notice } from "@/components/ui/Notice";
import { OfflineBanner } from "@/components/ui/OfflineBanner";
import { Screen } from "@/components/ui/Screen";
import { RequestCard } from "@/components/discover/RequestCard";
import { resultFeedback, tapFeedback } from "@/lib/device/haptics";
import { loadDiscoverFeed, toggleSavedRequest, type DiscoverRequest } from "@/lib/discover";
import { setSavedInList, skipRequest } from "@/lib/requests";
import { useSession } from "@/lib/session";
import { radius, spacing, type as typeScale, usePalette } from "@/lib/theme";

export default function DiscoverScreen() {
  const palette = usePalette();
  const router = useRouter();
  const { session, accountsAvailable } = useSession();
  const viewerId = session?.user?.id ?? null;

  const [requests, setRequests] = useState<DiscoverRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedError, setFeedError] = useState<string | null>(null);
  const [saveBusyId, setSaveBusyId] = useState<string | null>(null);
  /**
   * True only when the last read succeeded and returned zero rows. A list that
   * is empty because the reader skipped every card is not "no open requests".
   */
  const [feedEmpty, setFeedEmpty] = useState(false);
  // Guards against an older read settling after a newer one.
  const attemptRef = useRef(0);

  const load = useCallback(async () => {
    const attempt = ++attemptRef.current;
    try {
      const result = await loadDiscoverFeed();
      if (attempt !== attemptRef.current) return;
      if (result.status === "error" || result.error) {
        // A failed read is never an empty feed: drop any stale rows so the
        // reader sees the load-failure panel with a retry, not old content.
        setRequests([]);
        setFeedEmpty(false);
        setFeedError(result.error ?? "We could not load the bills feed right now. Please try again.");
      } else {
        setFeedError(null);
        setFeedEmpty(result.requests.length === 0);
        setRequests(result.requests);
      }
    } catch {
      if (attempt !== attemptRef.current) return;
      // Even a thrown read is a failure, never an empty feed.
      setRequests([]);
      setFeedEmpty(false);
      setFeedError("We could not load the bills feed right now. Please try again.");
    } finally {
      if (attempt === attemptRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!accountsAvailable) {
      setLoading(false);
      return;
    }
    void load();
  }, [accountsAvailable, viewerId, load]);

  async function refresh() {
    setRefreshing(true);
    // Clear the previous failure while re-issuing the read so the retry is
    // visibly in progress, then let `load` settle on the new outcome. The
    // previous card stays on screen until the fresh outcome replaces it.
    setFeedError(null);
    await load();
    setRefreshing(false);
  }

  /** Retry from the load-failure panel, with a visible in-progress notice. */
  async function retry() {
    setFeedError(null);
    setLoading(true);
    await load();
  }

  async function toggleSave(request: DiscoverRequest) {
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
      <View style={styles.headerTop}>
        <Text accessibilityRole="header" style={[styles.title, { color: palette.text }]}>
          Discover
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="About Helpr and how it works"
          hitSlop={8}
          onPress={() => {
            tapFeedback();
            router.push("/welcome");
          }}
          style={[styles.welcomeChip, { backgroundColor: palette.sage, borderColor: palette.border }]}
        >
          <Text style={[styles.welcomeChipText, { color: palette.primary }]}>How it works</Text>
        </Pressable>
      </View>
      <Text style={[styles.intro, { color: palette.muted }]}>
        Verified bills from people who need a hand. Read the story before you give.
      </Text>
    </View>
  );

  if (!accountsAvailable) {
    return (
      <Screen>
        {header}
        <Notice text="This app has no backend yet. Approved bill requests appear here once it is connected." />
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
            <OfflineBanner label="You are offline. The feed below may be out of date." />
            {error ? <Notice text={error} tone="error" /> : null}
            {loading ? <Notice text="Loading verified requests…" /> : null}
          </>
        }
        renderItem={({ item }) => (
          <RequestCard
            request={item}
            saveBusy={saveBusyId === item.id}
            onViewDetails={() => router.push(`/bill/${item.id}`)}
            onSupport={() => router.push(`/bill/${item.id}`)}
            onSkip={() => skip(item)}
            onToggleSave={() => void toggleSave(item)}
          />
        )}
        ItemSeparatorComponent={() => <View style={styles.separator} />}
        ListEmptyComponent={
          loading ? undefined : feedError !== null ? (
            <View testID="discover-feed-error">
              <EmptyState
                icon="alert-circle-outline"
                tone="error"
                title="We could not load the bills feed"
                message={feedError}
                actionLabel="Try again"
                onAction={() => void retry()}
              />
            </View>
          ) : feedEmpty ? (
            <View
              testID="discover-feed-empty"
              style={[styles.emptyCard, { backgroundColor: palette.surface, borderColor: palette.border }]}
            >
              <EmptyState
                icon="compass-outline"
                title="No open requests right now"
                message="Every approved bill has been fully funded or settled. Pull down to check again in a moment."
                actionLabel="Refresh"
                onAction={() => void refresh()}
              />
            </View>
          ) : (
            <View
              testID="discover-feed-cleared"
              style={[styles.emptyCard, { backgroundColor: palette.surface, borderColor: palette.border }]}
            >
              <EmptyState
                icon="checkmark-done-outline"
                title="You're all caught up"
                message="You skipped every request in this batch. Pull down to load the feed again."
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
  headerTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  welcomeChip: {
    borderWidth: 1,
    borderRadius: radius.lg,
    paddingVertical: spacing.xs,
    paddingHorizontal: spacing.md,
  },
  welcomeChipText: { fontSize: 13, fontWeight: "700" },
  title: { fontSize: typeScale.display, fontWeight: "700" },
  intro: { fontSize: typeScale.body, lineHeight: 22 },
  separator: { height: spacing.md },
  emptyCard: { borderWidth: 1, borderRadius: radius.lg, padding: spacing.md },
});
