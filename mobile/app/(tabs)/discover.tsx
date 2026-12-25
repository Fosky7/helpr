import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import {
  FlatList,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { EmptyState } from "@/components/ui/EmptyState";
import { Notice } from "@/components/ui/Notice";
import { OfflineBanner } from "@/components/ui/OfflineBanner";
import { Screen } from "@/components/ui/Screen";
import { RequestCard } from "@/components/discover/RequestCard";
import { resultFeedback, tapFeedback } from "@/lib/device/haptics";
import {
  BILL_CATEGORIES,
  CATEGORY_LABELS,
  loadDiscoverFeed,
  toggleSavedRequest,
  watchBillActivity,
  type BillCategory,
  type DiscoverRequest,
} from "@/lib/discover";
import { isExampleBillId, withExampleBills } from "@/lib/examples";
import { billDetailRoute } from "@/lib/links";
import { setSavedInList, skipRequest } from "@/lib/requests";
import { useSession } from "@/lib/session";
import { radius, spacing, type as typeScale, usePalette } from "@/lib/theme";

type CategoryFilter = "all" | BillCategory;

const FILTERS: { key: CategoryFilter; label: string; a11y: string }[] = [
  { key: "all", label: "All bills", a11y: "Show all bills" },
  ...BILL_CATEGORIES.map((category) => ({
    key: category as CategoryFilter,
    label: CATEGORY_LABELS[category],
    a11y: `Show ${CATEGORY_LABELS[category]} bills`,
  })),
];

/** Text a donor can search across on one bill card. */
function searchHaystack(request: DiscoverRequest): string {
  return [
    request.requesterName ?? "",
    request.providerName ?? "",
    request.summary ?? "",
    request.state ?? "",
    request.category,
    CATEGORY_LABELS[request.category] ?? "",
  ]
    .join(" ")
    .toLowerCase();
}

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
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<CategoryFilter>("all");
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

  // Live updates: an approval, a settled bill or a new contribution elsewhere
  // refreshes the feed without the reader reopening the screen.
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

  function openDetails(request: DiscoverRequest) {
    if (isExampleBillId(request.id)) {
      setError("This is an example bill, shown so the feed is never empty. It is not a real request to open.");
      return;
    }
    router.push(billDetailRoute(request.id));
  }

  const normalizedQuery = query.trim().toLowerCase();
  const hasFilter = category !== "all" || normalizedQuery.length > 0;

  /**
   * The visible list: the reader's category and search text applied on top of
   * the loaded feed. When a filter would leave the screen bare, clearly-marked
   * example bills that match the filter fill the gap.
   */
  const visible = useMemo(() => {
    if (category === "all" && normalizedQuery.length === 0) return requests;
    const byCategory = requests.filter(
      (request) => category === "all" || request.category === category,
    );
    const matched =
      normalizedQuery.length === 0
        ? byCategory
        : byCategory.filter((request) => searchHaystack(request).includes(normalizedQuery));
    return withExampleBills(matched, {
      minimum: 2,
      category: category === "all" ? null : category,
      query: normalizedQuery,
    });
  }, [requests, category, normalizedQuery]);

  const header = (
    <View style={styles.header}>
      <View style={styles.headerTop}>
        <Text accessibilityRole="header" style={[styles.title, { color: palette.text }]}>
          Discover
        </Text>
        <View style={styles.headerChips}>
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
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Open the donor leaderboard"
            hitSlop={8}
            onPress={() => {
              tapFeedback();
              router.push("/leaderboard");
            }}
            style={[styles.welcomeChip, { backgroundColor: palette.surface, borderColor: palette.border }]}
          >
            <Ionicons name="trophy-outline" size={14} color={palette.primary} />
            <Text style={[styles.welcomeChipText, { color: palette.primary }]}>Leaderboard</Text>
          </Pressable>
        </View>
      </View>
      <Text style={[styles.intro, { color: palette.muted }]}>
        Verified bills from people who need a hand. Read the story before you give.
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Submit a bill"
        onPress={() => {
          tapFeedback();
          router.push("/submit-bill");
        }}
        style={({ pressed }) => [
          styles.submitEntry,
          { backgroundColor: palette.primary, borderColor: palette.primary },
          pressed && styles.submitEntryPressed,
        ]}
      >
        <Ionicons name="add-circle-outline" size={18} color={palette.onPrimary} />
        <Text style={[styles.submitEntryText, { color: palette.onPrimary }]}>Submit a bill</Text>
      </Pressable>

      <View
        style={[
          styles.searchBox,
          { backgroundColor: palette.surface, borderColor: palette.border },
        ]}
      >
        <Ionicons name="search-outline" size={18} color={palette.muted} />
        <TextInput
          accessibilityLabel="Search bills"
          placeholder="Search by provider, category or story"
          placeholderTextColor={palette.muted}
          value={query}
          onChangeText={setQuery}
          style={[styles.searchInput, { color: palette.text }]}
          returnKeyType="search"
          autoCorrect={false}
          autoCapitalize="none"
        />
        {query.length > 0 ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Clear search"
            hitSlop={8}
            onPress={() => {
              tapFeedback();
              setQuery("");
            }}
          >
            <Ionicons name="close-circle" size={18} color={palette.muted} />
          </Pressable>
        ) : null}
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.filterRow}
      >
        {FILTERS.map((filter) => {
          const active = category === filter.key;
          return (
            <Pressable
              key={filter.key}
              accessibilityRole="button"
              accessibilityLabel={filter.a11y}
              accessibilityState={{ selected: active }}
              hitSlop={6}
              onPress={() => {
                tapFeedback();
                setCategory(filter.key);
              }}
              style={[
                styles.filterChip,
                {
                  backgroundColor: active ? palette.primary : palette.surface,
                  borderColor: active ? palette.primary : palette.border,
                },
              ]}
            >
              <Text
                style={[styles.filterText, { color: active ? palette.onPrimary : palette.text }]}
              >
                {filter.label}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>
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
        data={visible}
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
        renderItem={({ item }) => {
          const placeholderExample = isExampleBillId(item.id);
          return (
            <RequestCard
              request={item}
              saveBusy={saveBusyId === item.id}
              swipeEnabled={!placeholderExample}
              onViewDetails={() => openDetails(item)}
              onSupport={() => openDetails(item)}
              onSkip={() => skip(item)}
              onToggleSave={() => void toggleSave(item)}
            />
          );
        }}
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
                title="No open requests"
                message="There are no open requests to help with right now. Do you have a bill that needs a hand? Submit it and Helpr will review it."
                actionLabel="Submit a bill"
                onAction={() => router.push("/submit-bill")}
                secondaryLabel="Refresh"
                onSecondary={() => void refresh()}
              />
            </View>
          ) : hasFilter ? (
            <View
              testID="discover-filter-empty"
              style={[styles.emptyCard, { backgroundColor: palette.surface, borderColor: palette.border }]}
            >
              <EmptyState
                icon="search-outline"
                title="No bills match"
                message="No bills match your search or category yet. Clear the filters to see every open bill."
                actionLabel="Clear filters"
                onAction={() => {
                  setQuery("");
                  setCategory("all");
                }}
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
  headerChips: { flexDirection: "row", alignItems: "center", gap: spacing.xs },
  welcomeChip: {
    borderWidth: 1,
    borderRadius: radius.lg,
    paddingVertical: spacing.xs,
    paddingHorizontal: spacing.sm,
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  welcomeChipText: { fontSize: 13, fontWeight: "700" },
  title: { fontSize: typeScale.display, fontWeight: "700" },
  intro: { fontSize: typeScale.body, lineHeight: 22 },
  submitEntry: {
    marginTop: spacing.sm,
    minHeight: 48,
    borderRadius: radius.md,
    borderWidth: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.xs,
    paddingHorizontal: spacing.md,
  },
  submitEntryPressed: { opacity: 0.7 },
  submitEntryText: { fontSize: 15, fontWeight: "700" },
  searchBox: {
    marginTop: spacing.xs,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
    borderWidth: 1,
    borderRadius: radius.md,
    paddingHorizontal: spacing.sm,
    minHeight: 46,
  },
  searchInput: { flex: 1, fontSize: 15, paddingVertical: spacing.xs },
  filterRow: { gap: spacing.xs, paddingVertical: spacing.xs, paddingRight: spacing.sm },
  filterChip: {
    borderWidth: 1,
    borderRadius: radius.lg,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
  },
  filterText: { fontSize: 13, fontWeight: "600" },
  separator: { height: spacing.md },
  emptyCard: { borderWidth: 1, borderRadius: radius.lg, padding: spacing.md },
});
