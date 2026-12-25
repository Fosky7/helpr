import { useCallback, useState, type ComponentProps } from "react";
import { Ionicons } from "@expo/vector-icons";
import { router, useFocusEffect } from "expo-router";
import { Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Button } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Notice";
import { clearBadge, pushToken } from "@/lib/device/notifications";
import { resultFeedback, tapFeedback } from "@/lib/device/haptics";
import {
  formatNotificationTime,
  listNotifications,
  loadUnreadCount,
  markAllNotificationsRead,
  markNotificationRead,
  notificationKindMeta,
  type NotificationItem,
} from "@/lib/notifications";
import { registerPushToken } from "@/lib/profile";
import { useSession } from "@/lib/session";
import { radius, spacing, usePalette } from "@/lib/theme";

type IoniconName = ComponentProps<typeof Ionicons>["name"];
type InboxFilter = "all" | "unread";

export default function NotificationsScreen() {
  const palette = usePalette();
  const { session, loading: sessionLoading, accountsAvailable } = useSession();
  const signedIn = Boolean(session);

  const [items, setItems] = useState<NotificationItem[]>([]);
  const [unread, setUnread] = useState(0);
  const [filter, setFilter] = useState<InboxFilter>("all");
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [markingAll, setMarkingAll] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushNote, setPushNote] = useState<{ text: string; tone: "info" | "error" } | null>(null);

  const load = useCallback(
    async (mode: "initial" | "refresh" = "initial") => {
      if (!signedIn) return;
      if (mode === "refresh") setRefreshing(true);
      else setLoading(true);
      setError(null);

      const [list, count] = await Promise.all([
        listNotifications({ unreadOnly: filter === "unread" }),
        loadUnreadCount(),
      ]);

      setItems(list.items);
      setUnread(count.count);
      if (list.error) setError(list.error);
      else if (count.error) setError(count.error);

      if (mode === "refresh") setRefreshing(false);
      else setLoading(false);

      void clearBadge();
    },
    [filter, signedIn],
  );

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  async function markRead(item: NotificationItem) {
    if (busyId !== null || item.readAt) return;
    setBusyId(item.id);
    setError(null);
    const result = await markNotificationRead(item.id);
    setBusyId(null);

    if (result.error) {
      setError(result.error);
      return;
    }

    tapFeedback();
    const readAt = result.item?.readAt ?? new Date().toISOString();
    setItems((previous) =>
      filter === "unread"
        ? previous.filter((entry) => entry.id !== item.id)
        : previous.map((entry) => (entry.id === item.id ? { ...entry, readAt } : entry)),
    );
    setUnread((previous) => Math.max(0, previous - 1));
  }

  async function markAllRead() {
    if (markingAll || unread === 0) return;
    setMarkingAll(true);
    setError(null);
    const result = await markAllNotificationsRead();
    setMarkingAll(false);

    if (result.error) {
      setError(result.error);
      return;
    }
    resultFeedback(true);
    await load();
  }

  async function enablePushOnThisPhone() {
    if (pushBusy) return;
    setPushBusy(true);
    setPushNote(null);

    const issued = await pushToken();
    if (!issued.ok) {
      setPushBusy(false);
      const text =
        issued.reason === "denied"
          ? "Notifications are switched off for Helpr in your phone settings. You can turn them back on there."
          : issued.reason === "simulator"
            ? "Push notifications need a real phone. In-app notifications still appear here."
            : "Push notifications are not configured for this build yet. In-app notifications still appear here.";
      setPushNote({ text, tone: "error" });
      return;
    }

    const saved = await registerPushToken({
      token: issued.token,
      platform: Platform.OS === "ios" ? "ios" : "android",
    });
    setPushBusy(false);

    if (saved.error) {
      setPushNote({ text: saved.error, tone: "error" });
      return;
    }
    resultFeedback(true);
    setPushNote({ text: "This phone will now receive Helpr notifications.", tone: "info" });
  }

  function goBack() {
    tapFeedback();
    if (router.canGoBack()) router.back();
    else router.replace("/(tabs)/account");
  }

  function changeFilter(next: InboxFilter) {
    if (next === filter) return;
    tapFeedback();
    setFilter(next);
    setLoading(true);
  }

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: palette.background }]} edges={["top", "bottom"]}>
      <View style={[styles.header, { borderBottomColor: palette.border }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Go back"
          onPress={goBack}
          hitSlop={10}
          style={({ pressed }) => [
            styles.iconButton,
            { backgroundColor: palette.surface, borderColor: palette.border },
            pressed && styles.pressed,
          ]}
        >
          <Ionicons name="chevron-back" size={20} color={palette.text} />
        </Pressable>
        <Text accessibilityRole="header" numberOfLines={1} style={[styles.headerTitle, { color: palette.text }]}>
          Notifications
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Refresh notifications"
          onPress={() => void load("refresh")}
          hitSlop={10}
          style={({ pressed }) => [
            styles.iconButton,
            { backgroundColor: palette.surface, borderColor: palette.border },
            pressed && styles.pressed,
          ]}
        >
          <Ionicons name="refresh" size={20} color={palette.text} />
        </Pressable>
      </View>

      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void load("refresh")}
            tintColor={palette.muted}
          />
        }
      >
        {!accountsAvailable ? (
          <Notice text="This app has no accounts yet. Notifications appear here once this app is connected to a backend." />
        ) : sessionLoading ? (
          <Notice text="Checking your session…" />
        ) : !session ? (
          <>
            <Text style={[styles.lead, { color: palette.muted }]}>
              Sign in to follow your contributions, refunds, reports and bill requests in one place.
            </Text>
            <Button
              label="Sign in to see notifications"
              onPress={() => router.push({ pathname: "/auth", params: { next: "/notifications" } })}
            />
          </>
        ) : (
          <>
            <Text style={[styles.lead, { color: palette.muted }]}>
              {unread > 0
                ? `You have ${unread} unread ${unread === 1 ? "notification" : "notifications"}.`
                : "You are all caught up."}
            </Text>

            {error ? <Notice text={error} tone="error" /> : null}
            {pushNote ? <Notice text={pushNote.text} tone={pushNote.tone} /> : null}

            <View style={styles.filterRow}>
              {(["all", "unread"] as InboxFilter[]).map((option) => {
                const active = option === filter;
                return (
                  <Pressable
                    key={option}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    accessibilityLabel={option === "all" ? "Show all notifications" : "Show unread notifications"}
                    onPress={() => changeFilter(option)}
                    style={[
                      styles.filterChip,
                      {
                        backgroundColor: active ? palette.primary : palette.surface,
                        borderColor: active ? palette.primary : palette.border,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.filterText,
                        { color: active ? palette.onPrimary : palette.text },
                      ]}
                    >
                      {option === "all" ? "All" : `Unread${unread > 0 ? ` (${unread})` : ""}`}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <Button
              label="Mark all as read"
              variant="secondary"
              busy={markingAll}
              disabled={markingAll || unread === 0}
              onPress={() => void markAllRead()}
            />

            <Button
              label="Turn on notifications for this phone"
              variant="secondary"
              busy={pushBusy}
              disabled={pushBusy}
              onPress={() => void enablePushOnThisPhone()}
            />

            {loading ? (
              <Notice text="Loading your notifications…" />
            ) : items.length === 0 ? (
              <View style={[styles.emptyCard, { backgroundColor: palette.surface, borderColor: palette.border }]}>
                <Ionicons name="notifications-outline" size={36} color={palette.muted} />
                <Text accessibilityRole="header" style={[styles.emptyTitle, { color: palette.text }]}>
                  {filter === "unread" ? "Nothing unread" : "No notifications yet"}
                </Text>
                <Text style={[styles.emptyBody, { color: palette.muted }]}>
                  {filter === "unread"
                    ? "Every notification has been read. Switch to All to look back over them."
                    : "We will let you know here when a bill you follow is approved or paid, a contribution is confirmed, or a refund or report changes."}
                </Text>
              </View>
            ) : (
              items.map((item) => {
                const meta = notificationKindMeta(item.kind);
                const unreadItem = item.readAt === null;
                const busy = busyId === item.id;
                return (
                  <View
                    key={item.id}
                    style={[
                      styles.card,
                      {
                        backgroundColor: palette.surface,
                        borderColor: unreadItem ? palette.primary : palette.border,
                      },
                    ]}
                  >
                    <View style={styles.cardTop}>
                      <View
                        style={[
                          styles.iconWrap,
                          { backgroundColor: palette.background, borderColor: palette.border },
                        ]}
                      >
                        <Ionicons name={meta.icon as IoniconName} size={18} color={palette.primary} />
                      </View>
                      <View style={styles.cardHeading}>
                        <Text style={[styles.cardTitle, { color: palette.text }]}>{item.title}</Text>
                        <Text style={[styles.cardMeta, { color: palette.muted }]}>
                          {meta.label} · {formatNotificationTime(item.createdAt)}
                        </Text>
                      </View>
                      {unreadItem ? (
                        <View
                          accessible
                          accessibilityLabel="Unread"
                          style={[styles.dot, { backgroundColor: palette.primary }]}
                        />
                      ) : null}
                    </View>

                    <Text style={[styles.cardBody, { color: palette.muted }]}>{item.body}</Text>

                    {unreadItem ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`Mark "${item.title}" as read`}
                        disabled={busy}
                        onPress={() => void markRead(item)}
                        hitSlop={8}
                        style={({ pressed }) => [
                          styles.readButton,
                          { borderColor: palette.border, backgroundColor: palette.background },
                          (pressed || busy) && styles.pressed,
                        ]}
                      >
                        <Text style={[styles.readButtonText, { color: palette.primary }]}>
                          {busy ? "Marking…" : "Mark as read"}
                        </Text>
                      </Pressable>
                    ) : (
                      <Text style={[styles.readNote, { color: palette.muted }]}>Read</Text>
                    )}
                  </View>
                );
              })
            )}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  iconButton: {
    width: 40,
    height: 40,
    borderRadius: radius.md,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  headerTitle: { flex: 1, fontSize: 16, fontWeight: "700", textAlign: "center" },
  pressed: { opacity: 0.7 },
  content: { padding: spacing.md, paddingBottom: spacing.xl, gap: spacing.md },
  lead: { fontSize: 15, lineHeight: 22 },
  filterRow: { flexDirection: "row", gap: spacing.sm },
  filterChip: {
    flex: 1,
    minHeight: 44,
    borderRadius: radius.md,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: spacing.sm,
  },
  filterText: { fontSize: 14, fontWeight: "600" },
  emptyCard: {
    borderRadius: radius.lg,
    borderWidth: 1,
    padding: spacing.lg,
    alignItems: "center",
    gap: spacing.sm,
  },
  emptyTitle: { fontSize: 18, fontWeight: "700", textAlign: "center" },
  emptyBody: { fontSize: 15, lineHeight: 22, textAlign: "center" },
  card: {
    borderRadius: radius.lg,
    borderWidth: 1,
    padding: spacing.md,
    gap: spacing.sm,
  },
  cardTop: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  iconWrap: {
    width: 40,
    height: 40,
    borderRadius: radius.md,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  cardHeading: { flex: 1, gap: 2 },
  cardTitle: { fontSize: 15, fontWeight: "700" },
  cardMeta: { fontSize: 12 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  cardBody: { fontSize: 15, lineHeight: 22 },
  readButton: {
    alignSelf: "flex-start",
    minHeight: 40,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  readButtonText: { fontSize: 14, fontWeight: "600" },
  readNote: { fontSize: 13 },
});
