import { useCallback, useRef, useState } from "react";
import { useFocusEffect, useRouter } from "expo-router";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { CloserBillCard } from "@/components/home/CloserBillCard";
import { HomeBillCard } from "@/components/home/HomeBillCard";
import { HomeHeader } from "@/components/home/HomeHeader";
import { HomeSignedOut } from "@/components/home/HomeSignedOut";
import { HomeStats, type HomeStat } from "@/components/home/HomeStats";
import { useHomeData } from "@/components/home/useHomeData";
import { Notice } from "@/components/ui/Notice";
import { OfflineBanner } from "@/components/ui/OfflineBanner";
import { Screen } from "@/components/ui/Screen";
import { tapFeedback } from "@/lib/device/haptics";
import { isExampleBillId } from "@/lib/examples";
import { APP_ROUTES } from "@/lib/links";
import { formatNaira } from "@/lib/money";
import { gatedRoute, useSession } from "@/lib/session";
import { radius, spacing, type as typeScale, usePalette } from "@/lib/theme";

/**
 * The Home tab: the first destination in the bar. Signed in, it greets the
 * person by name and shows their total given, the bills they follow and the
 * open bill closest to being paid. Signed out, it invites them to join and
 * shows a bill or two that still need help.
 */
export default function HomeScreen() {
  const palette = usePalette();
  const router = useRouter();
  const { session, accountsAvailable } = useSession();
  const { snapshot, loading, refreshing, error, refresh } = useHomeData();
  const firstFocus = useRef(true);
  const [exampleNote, setExampleNote] = useState<string | null>(null);

  // Re-read the followed bills each time Home comes back into view so saving or
  // removing a bookmark in Discover is reflected in the count without a reload.
  useFocusEffect(
    useCallback(() => {
      if (firstFocus.current) {
        firstFocus.current = false;
        return;
      }
      void refresh();
    }, [refresh]),
  );

  const subtitle = session
    ? "Here is what your giving has done so far."
    : "Verified bills from people who need a hand.";

  const stats: HomeStat[] = [
    {
      key: "given",
      icon: "heart-outline",
      label: "Total given",
      value: formatNaira(snapshot.totalGivenKobo),
      hint:
        snapshot.totalGivenKobo > 0
          ? "Confirmed contributions to verified bills"
          : "Nothing given yet — your first gift starts here",
      hero: true,
    },
    {
      key: "followed",
      icon: "bookmark-outline",
      label: "Bills followed",
      value: String(snapshot.billsFollowed),
      hint:
        snapshot.billsFollowed === 0
          ? "Save a bill to follow it"
          : snapshot.billsFollowed === 1
            ? "1 saved bill, ready when you are"
            : `${snapshot.billsFollowed} saved bills, ready when you are`,
    },
    {
      key: "closest",
      icon: "trending-up-outline",
      label: "Closest bill",
      value: snapshot.closestPercent > 0 ? `${snapshot.closestPercent}%` : "—",
      hint: snapshot.closestBill
        ? "covered so far"
        : snapshot.feedFailed
          ? "Could not load open bills right now"
          : "No open bills right now",
    },
  ];

  function openBill(id: string) {
    tapFeedback();
    if (isExampleBillId(id)) {
      setExampleNote(
        "This is an example bill, shown so the feed is never empty. It is not a real request to open.",
      );
      return;
    }
    setExampleNote(null);
    router.push(`/bills/${id}`);
  }

  // One shared gated navigation to the real bill form: signed in it opens the
  // form directly, signed out it opens sign-in first.
  function openSubmitBill() {
    tapFeedback();
    router.push(gatedRoute(APP_ROUTES.submitBill, session));
  }

  return (
    <Screen>
      <OfflineBanner label="You are offline. Your totals may be out of date." />

      <HomeHeader
        name={snapshot.name}
        subtitle={subtitle}
        refreshing={refreshing}
        onRefresh={() => {
          tapFeedback();
          void refresh();
        }}
      />

      {exampleNote ? <Notice text={exampleNote} /> : null}

      {loading && session ? (
        <View style={styles.loading}>
          <ActivityIndicator color={palette.primary} />
          <Text style={[styles.loadingText, { color: palette.muted }]}>
            Adding up your giving…
          </Text>
        </View>
      ) : null}

      {error ? <Notice text={error} tone="error" /> : null}

      {session ? (
        <Pressable
          testID="home-submit-bill"
          accessibilityRole="button"
          accessibilityLabel="Submit a bill"
          accessibilityHint="Opens the Submit a bill form."
          onPress={openSubmitBill}
          style={({ pressed }) => [
            styles.submitAction,
            { backgroundColor: palette.surface, borderColor: palette.border },
            pressed && styles.pressed,
          ]}
        >
          <Text style={[styles.submitActionText, { color: palette.primary }]}>Submit a bill</Text>
        </Pressable>
      ) : null}

      {session ? (
        <>
          <HomeStats stats={stats} />
          {snapshot.closestBill ? (
            <CloserBillCard
              request={snapshot.closestBill}
              percent={snapshot.closestPercent}
              onPress={() => openBill(snapshot.closestBill!.id)}
            />
          ) : null}

          {snapshot.followedBills.length > 0 ? (
            <View style={styles.followed}>
              <View style={styles.followedHead}>
                <Text
                  accessibilityRole="header"
                  style={[styles.followedTitle, { color: palette.text }]}
                >
                  Bills you follow
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="See all bills you follow"
                  hitSlop={8}
                  onPress={() => {
                    tapFeedback();
                    router.push("/saved");
                  }}
                >
                  <Text style={[styles.seeAll, { color: palette.primary }]}>See all</Text>
                </Pressable>
              </View>
              {snapshot.followedBills.map((bill) => (
                <HomeBillCard key={bill.id} request={bill} onPress={() => openBill(bill.id)} />
              ))}
            </View>
          ) : null}
        </>
      ) : (
        <HomeSignedOut
          needsHelp={snapshot.needsHelp}
          loading={loading}
          onJoin={() => {
            tapFeedback();
            router.push("/auth");
          }}
          onBrowse={() => {
            tapFeedback();
            router.push("/discover");
          }}
          onOpenBill={openBill}
          onSubmitBill={openSubmitBill}
        />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  loading: { alignItems: "center", gap: spacing.sm, paddingVertical: spacing.md },
  loadingText: { fontSize: typeScale.small },
  followed: { gap: spacing.xs },
  followedHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  followedTitle: { fontSize: typeScale.heading, fontWeight: "700" },
  seeAll: { fontSize: typeScale.small, fontWeight: "700" },
  submitAction: {
    alignSelf: "flex-start",
    borderWidth: 1,
    borderRadius: radius.md,
    paddingHorizontal: spacing.sm,
    paddingVertical: 8,
  },
  submitActionText: { fontSize: 14, fontWeight: "700" },
  pressed: { opacity: 0.75 },
});
