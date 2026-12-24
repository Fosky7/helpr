import { useCallback, useState } from "react";
import { useFocusEffect, useRouter } from "expo-router";
import { FlatList, RefreshControl, StyleSheet, Text, View } from "react-native";
import { EmptyState } from "@/components/ui/EmptyState";
import { Notice } from "@/components/ui/Notice";
import { OfflineBanner } from "@/components/ui/OfflineBanner";
import { Screen } from "@/components/ui/Screen";
import { RequestCard } from "@/components/discover/RequestCard";
import { resultFeedback, tapFeedback } from "@/lib/device/haptics";
import {
  loadSavedRequests,
  toggleSavedRequest,
  type DiscoverRequest,
} from "@/lib/discover";
import { useSession } from "@/lib/session";
import { radius, spacing, type as typeScale, usePalette } from "@/lib/theme";

export default function SavedScreen() {
  const palette = usePalette();
  const router = useRouter();
  const { session, accountsAvailable } = useSession();

  const [requests, setRequests] = useState<DiscoverRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saveBusyId, setSaveBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!accountsAvailable) {
      setRequests([]);
      setError(null);
      setLoading(false);
      return;
    }
    if (!session) {
      setRequests([]);
      setError(null);
      setLoading(false);
      return;
    }
    const result = await loadSavedRequests();
    setRequests(result.requests);
    setError(result.error);
    setLoading(false);
  }, [accountsAvailable, session]);

  // Reload every time the tab comes into view so newly saved bills appear.
  useFocusEffect(
    useCallback(() => {
      if (!accountsAvailable) {
        setLoading(false);
        return;
      }
      void load();
    }, [accountsAvailable, load]),
  );

  async function refresh() {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }

  async function removeSaved(request: DiscoverRequest) {
    setSaveBusyId(request.id);
    const result = await toggleSavedRequest(request.id, false);
    setSaveBusyId(null);
    resultFeedback(!result.error);
    if (result.error) {
      setError(result.error);
      return;
    }
    setError(null);
    setRequests((current) => current.filter((item) => item.id !== request.id));
  }

  function skip(request: DiscoverRequest) {
    tapFeedback();
    void removeSaved(request);
  }

  const header = (
    <View style={styles.header}>
      <Text accessibilityRole="header" style={[styles.title, { color: palette.text }]}>
        Saved
      </Text>
      <Text style={[styles.intro, { color: palette.muted }]}>
        Requests you bookmarked. Tap the bookmark again to remove one.
      </Text>
    </View>
  );

  if (!accountsAvailable) {
    return (
      <Screen>
        {header}
        <Notice text="This app has no backend yet. Saved requests appear here once it is connected." />
      </Screen>
    );
  }

  if (!session) {
    return (
      <Screen>
        {header}
        <EmptyState
          icon="bookmark-outline"
          title="Sign in to keep saved requests"
          message="Sign in to bookmark bill requests and find them again here."
          actionLabel="Sign in"
          onAction={() => router.push("/auth")}
        />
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
            <OfflineBanner label="You are offline. The saved list below may be out of date." />
            {error ? <Notice text={error} tone="error" /> : null}
            {loading ? <Notice text="Loading saved requests…" /> : null}
          </>
        }
        renderItem={({ item }) => (
          <RequestCard
            request={item}
            saveBusy={saveBusyId === item.id}
            onViewDetails={() => router.push(`/bill/${item.id}`)}
            onSupport={() => router.push(`/bill/${item.id}`)}
            onSkip={() => skip(item)}
            onToggleSave={() => void removeSaved(item)}
          />
        )}
        ItemSeparatorComponent={() => <View style={styles.separator} />}
        ListEmptyComponent={
          loading ? undefined : (
            <View style={[styles.emptyCard, { backgroundColor: palette.surface, borderColor: palette.border }]}>
              <EmptyState
                icon="bookmark-outline"
                title="No saved requests yet"
                message="Tap the bookmark on any bill request in Discover and it will be waiting here for you."
                actionLabel="Browse Discover"
                onAction={() => router.push("/discover")}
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
