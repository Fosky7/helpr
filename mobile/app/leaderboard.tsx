import { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Image,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Screen } from "@/components/ui/Screen";
import { EmptyState } from "@/components/ui/EmptyState";
import { Button } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Notice";
import {
  loadDonorLeaderboard,
  viewerEntry,
  type LeaderboardEntry,
} from "@/lib/leaderboard";
import { watchBillActivity } from "@/lib/discover";
import { formatNaira } from "@/lib/money";
import { useSession } from "@/lib/session";
import { tapFeedback } from "@/lib/device/haptics";
import { radius, spacing, type as typeScale, usePalette } from "@/lib/theme";

function giftCount(gifts: number): string {
  return gifts === 1 ? "1 gift" : String(gifts) + " gifts";
}

/**
 * The donor leaderboard: everyone who has given, ranked by their verified
 * total contribution. Donations stay private; the ranking comes from one
 * read-only server function, and the signed-in donor's own row is highlighted.
 */
export default function LeaderboardScreen() {
  const palette = usePalette();
  const { session, accountsAvailable } = useSession();
  const [entries, setEntries] = useState<LeaderboardEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!accountsAvailable) {
      setEntries([]);
      setError(null);
      setLoading(false);
      return;
    }
    const result = await loadDonorLeaderboard(50);
    setEntries(result.entries);
    setError(result.error);
    setLoading(false);
  }, [accountsAvailable]);

  useEffect(() => {
    void load();
  }, [load]);

  // Live: a contribution confirmed elsewhere refreshes the board without the
  // reader reopening the screen.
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

  const refresh = useCallback(async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }, [load]);

  const mine = viewerEntry(entries);
  const isSignedIn = Boolean(session);

  if (loading) {
    return (
      <Screen title="Leaderboard" back>
        <View style={styles.centered}>
          <ActivityIndicator color={palette.primary} />
          <Text style={[styles.muted, { color: palette.muted }]}>
            Counting the kindness on Helpr...
          </Text>
        </View>
      </Screen>
    );
  }

  return (
    <Screen title="Leaderboard" back>
      <Text style={[styles.intro, { color: palette.muted }]}>
        Donors ranked by the total they have given to verified bills. Individual
        donations stay private.
      </Text>

      {error ? (
        <View style={styles.stack}>
          <Notice text={error} tone="error" />
          <Button
            label="Try again"
            variant="secondary"
            busy={refreshing}
            onPress={() => void refresh()}
          />
        </View>
      ) : null}

      {mine ? (
        <View
          style={[
            styles.youCard,
            { backgroundColor: palette.sage, borderColor: palette.primary },
          ]}
        >
          <Ionicons name="ribbon-outline" size={20} color={palette.primary} />
          <View style={styles.youText}>
            <Text style={[styles.youTitle, { color: palette.primary }]}>
              {"Your rank: #" + String(mine.rank)}
            </Text>
            <Text style={[styles.muted, { color: palette.text }]}>
              {formatNaira(mine.totalKobo) + " given across " + giftCount(mine.gifts)}
            </Text>
          </View>
        </View>
      ) : null}

      {entries.length === 0 ? (
        <EmptyState
          title="No donors yet"
          message={
            isSignedIn
              ? "Once a contribution is confirmed, donors appear here ranked by their total giving."
              : "Sign in to see how you rank, and to follow the bills you help."
          }
          icon="trophy-outline"
          tone={error ? "error" : "empty"}
        />
      ) : (
        <View style={styles.list}>
          {entries.map((entry) => {
            const highlight = entry.isViewer;
            return (
              <Pressable
                key={entry.donorId + "-" + String(entry.rank)}
                accessibilityRole="button"
                accessibilityLabel={
                  "Rank " + String(entry.rank) + ", " + entry.displayName +
                  ", " + formatNaira(entry.totalKobo) + " given"
                }
                onPress={() => tapFeedback()}
                style={[
                  styles.row,
                  {
                    backgroundColor: highlight ? palette.sage : palette.surface,
                    borderColor: highlight ? palette.primary : palette.border,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.rank,
                    { color: entry.rank <= 3 ? palette.primary : palette.muted },
                  ]}
                >
                  {"#" + String(entry.rank)}
                </Text>

                {entry.avatarUrl ? (
                  <Image
                    source={{ uri: entry.avatarUrl }}
                    style={[styles.avatar, { borderColor: palette.border }]}
                    accessibilityIgnoresInvertColors
                  />
                ) : (
                  <View
                    style={[
                      styles.avatar,
                      styles.avatarFallback,
                      { backgroundColor: palette.background, borderColor: palette.border },
                    ]}
                  >
                    <Text style={[styles.initials, { color: palette.primary }]}>
                      {entry.initials}
                    </Text>
                  </View>
                )}

                <View style={styles.rowText}>
                  <Text numberOfLines={1} style={[styles.name, { color: palette.text }]}>
                    {highlight ? entry.displayName + "  (you)" : entry.displayName}
                  </Text>
                  <Text style={[styles.gifts, { color: palette.muted }]}>
                    {giftCount(entry.gifts)}
                  </Text>
                </View>

                <Text style={[styles.total, { color: palette.primary }]}>
                  {formatNaira(entry.totalKobo)}
                </Text>
              </Pressable>
            );
          })}
        </View>
      )}

      <Button
        label="Refresh"
        variant="secondary"
        busy={refreshing}
        onPress={() => void refresh()}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  centered: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: spacing.xl,
    gap: spacing.sm,
  },
  intro: { fontSize: typeScale.small, lineHeight: 20 },
  muted: { fontSize: typeScale.small, lineHeight: 18 },
  stack: { gap: spacing.sm },
  youCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    borderWidth: 1,
    borderRadius: radius.lg,
    padding: spacing.md,
  },
  youText: { flex: 1, gap: 2 },
  youTitle: { fontSize: typeScale.body, fontWeight: "700" },
  list: { gap: spacing.sm },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    borderWidth: 1,
    borderRadius: radius.md,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
  },
  rank: { width: 34, fontSize: typeScale.body, fontWeight: "700" },
  avatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 1,
  },
  avatarFallback: { alignItems: "center", justifyContent: "center" },
  initials: { fontSize: typeScale.small, fontWeight: "700" },
  rowText: { flex: 1, gap: 2 },
  name: { fontSize: typeScale.body, fontWeight: "600" },
  gifts: { fontSize: typeScale.tiny },
  total: { fontSize: typeScale.small, fontWeight: "700" },
});
