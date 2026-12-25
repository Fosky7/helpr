import { useCallback, useEffect, useState } from "react";
import { useRouter } from "expo-router";
import { Linking, Platform, Pressable, StyleSheet, Switch, Text, View } from "react-native";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Notice } from "@/components/ui/Notice";
import { OfflineBanner } from "@/components/ui/OfflineBanner";
import { Screen } from "@/components/ui/Screen";
import { TextField } from "@/components/ui/TextField";
import { callBackendFunction, requireBackend } from "@/lib/backend";
import { formatNaira } from "@/lib/contributions";
import { resultFeedback, tapFeedback } from "@/lib/device/haptics";
import { pushToken } from "@/lib/device/notifications";
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  SUPPORT_EMAIL,
  loadMyProfile,
  loadNotificationSettings,
  registerPushToken,
  saveMyProfile,
  saveNotificationSettings,
  type MyProfile,
  type NotificationSettings,
  type NotificationSettingsPatch,
} from "@/lib/profile";
import { useSession } from "@/lib/session";
import { radius, spacing, usePalette } from "@/lib/theme";

type BooleanKey =
  | "pushEnabled"
  | "contributions"
  | "requestUpdates"
  | "settlements"
  | "refunds"
  | "disputes"
  | "productUpdates";

const TOGGLES: { key: BooleanKey; label: string; hint: string }[] = [
  { key: "pushEnabled", label: "Push notifications", hint: "Let Helpr notify this phone at all." },
  { key: "contributions", label: "Contribution updates", hint: "When a payment is confirmed, pending or refunded." },
  { key: "requestUpdates", label: "Bill request updates", hint: "Progress on requests you follow or submit." },
  { key: "settlements", label: "Settlement news", hint: "When a bill you helped fund is paid to the issuer." },
  { key: "refunds", label: "Refunds", hint: "Decisions and progress on refund requests." },
  { key: "disputes", label: "Disputes", hint: "Updates on a report or dispute you raised." },
  { key: "productUpdates", label: "Helpr news", hint: "Occasional product announcements." },
];

function ToggleRow({
  label,
  hint,
  value,
  onValueChange,
}: {
  label: string;
  hint: string;
  value: boolean;
  onValueChange: (next: boolean) => void;
}) {
  const palette = usePalette();
  return (
    <View style={styles.toggleRow}>
      <View style={styles.toggleText}>
        <Text style={[styles.rowTitle, { color: palette.text }]}>{label}</Text>
        <Text style={[styles.hint, { color: palette.muted }]}>{hint}</Text>
      </View>
      <Switch
        accessibilityRole="switch"
        accessibilityLabel={label}
        value={value}
        onValueChange={onValueChange}
        trackColor={{ false: palette.border, true: palette.primary }}
        thumbColor={palette.surface}
      />
    </View>
  );
}

/** The newest payment attempt that is still waiting on Paystack. */
interface PendingPayment {
  reference: string;
  contributionId: string;
  amountKobo: number;
  status: string;
}

interface PendingPaymentResult {
  payment: PendingPayment | null;
  error: string | null;
}

interface VerifyPaymentResponse {
  reference: string | null;
  status: "paid" | "failed" | "pending";
  paid: boolean;
  retryable: boolean;
  message: string | null;
}

// Only statuses the database really knows. Asking for a status that does not
// exist makes the whole lookup fail, which showed a red payment notice even
// when nothing was pending.
const OPEN_ATTEMPT_STATUSES = ["initialized", "pending"];

const PAYMENT_CHECK_FAILED =
  "We could not check whether you have a pending payment. This is a connection problem, not a payment problem. Tap Try again.";

/**
 * Reads the donor's newest open payment attempt so a checkout that was
 * abandoned is visible here instead of silently staying pending. Read-only:
 * the server still decides whether a payment is really paid. Returns no error
 * when there is simply nothing pending.
 */
async function loadPendingPayment(): Promise<PendingPaymentResult> {
  try {
    const db = requireBackend();
    const { data, error } = await db
      .from("payment_attempts")
      .select("reference, contribution_id, amount_kobo, status, created_at")
      .in("status", OPEN_ATTEMPT_STATUSES)
      .order("created_at", { ascending: false })
      .limit(1);
    if (error) {
      return { payment: null, error: PAYMENT_CHECK_FAILED };
    }
    const row = (Array.isArray(data) ? data[0] : data) as
      | {
          reference?: unknown;
          contribution_id?: unknown;
          amount_kobo?: unknown;
          status?: unknown;
        }
      | undefined;
    const reference = typeof row?.reference === "string" ? row.reference.trim() : "";
    if (!row || reference.length === 0) return { payment: null, error: null };
    const amount = Number(row.amount_kobo);
    return {
      payment: {
        reference,
        contributionId: typeof row.contribution_id === "string" ? row.contribution_id : "",
        amountKobo: Number.isFinite(amount) && amount > 0 ? Math.round(amount) : 0,
        status: typeof row.status === "string" ? row.status : "pending",
      },
      error: null,
    };
  } catch {
    return { payment: null, error: PAYMENT_CHECK_FAILED };
  }
}

export default function SettingsScreen() {
  const palette = usePalette();
  const router = useRouter();
  const { session, accountsAvailable, loading: sessionLoading, signOut } = useSession();

  const [profile, setProfile] = useState<MyProfile | null>(null);
  const [firstName, setFirstName] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [phone, setPhone] = useState("");
  const [homeState, setHomeState] = useState("");
  const [preferences, setPreferences] = useState<NotificationSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; tone: "info" | "error" } | null>(null);
  const [busy, setBusy] = useState<"profile" | "phone" | "signout" | null>(null);
  const [phoneConnected, setPhoneConnected] = useState(false);
  const [pendingPayment, setPendingPayment] = useState<PendingPayment | null>(null);
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [checkingPayment, setCheckingPayment] = useState(false);
  const [retryingPaymentCheck, setRetryingPaymentCheck] = useState(false);

  const load = useCallback(async () => {
    const [profileResult, settingsResult, paymentResult] = await Promise.all([
      loadMyProfile(),
      loadNotificationSettings(),
      loadPendingPayment(),
    ]);
    setPendingPayment(paymentResult.payment);
    setPaymentError(paymentResult.error);
    setProfile(profileResult.profile);
    if (profileResult.profile) {
      setFirstName(profileResult.profile.firstName ?? "");
      setDisplayName(profileResult.profile.displayName ?? "");
      setPhone(profileResult.profile.phone ?? "");
      setHomeState(profileResult.profile.state ?? "");
    }
    setPreferences(settingsResult.settings ?? DEFAULT_NOTIFICATION_SETTINGS);
    setError(profileResult.error ?? settingsResult.error);
    setLoading(false);
  }, []);

  useEffect(() => {
    if (!session) {
      setProfile(null);
      setPreferences(null);
      setPendingPayment(null);
      setPaymentError(null);
      setRetryingPaymentCheck(false);
      setError(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    void load();
  }, [session, load]);

  async function saveProfile() {
    setBusy("profile");
    setNotice(null);
    const result = await saveMyProfile({ firstName, displayName, phone, state: homeState });
    setBusy(null);
    resultFeedback(!result.error);
    if (result.error) {
      setNotice({ text: result.error, tone: "error" });
      return;
    }
    setProfile(result.profile);
    setNotice({ text: "Your details are saved.", tone: "info" });
  }

  async function updateToggle(key: BooleanKey, value: boolean) {
    if (!preferences) return;
    const previous = preferences;
    tapFeedback();
    setPreferences({ ...preferences, [key]: value });
    const patch = { [key]: value } as NotificationSettingsPatch;
    const result = await saveNotificationSettings(patch);
    resultFeedback(!result.error);
    if (result.error) {
      setPreferences(previous);
      setNotice({ text: result.error, tone: "error" });
      return;
    }
    if (result.settings) setPreferences(result.settings);
  }

  async function connectPhone() {
    setBusy("phone");
    setNotice(null);
    const token = await pushToken();
    if (!token.ok) {
      setBusy(null);
      const text =
        token.reason === "denied"
          ? "Notifications are turned off for Helpr in your phone settings. Turn them on there and try again."
          : token.reason === "simulator"
            ? "Push notifications need a real phone, so this device was not registered."
            : "This build is not connected to push delivery yet, so this phone was not registered.";
      setNotice({ text, tone: "error" });
      return;
    }
    const result = await registerPushToken({
      token: token.token,
      platform: Platform.OS === "ios" ? "ios" : "android",
    });
    setBusy(null);
    resultFeedback(!result.error);
    if (result.error) {
      setNotice({ text: result.error, tone: "error" });
      return;
    }
    setPhoneConnected(true);
    setNotice({ text: "This phone will now receive Helpr notifications.", tone: "info" });
  }

  async function retryPendingPaymentCheck() {
    if (retryingPaymentCheck) return;
    setRetryingPaymentCheck(true);
    const result = await loadPendingPayment();
    setPendingPayment(result.payment);
    setPaymentError(result.error);
    setRetryingPaymentCheck(false);
    resultFeedback(!result.error);
  }

  async function refreshPendingPayment() {
    if (!pendingPayment || checkingPayment) return;
    setCheckingPayment(true);
    setNotice(null);
    try {
      const result = await callBackendFunction<VerifyPaymentResponse>("paystack-verify", {
        reference: pendingPayment.reference,
      });
      resultFeedback(Boolean(result.paid));
      if (result.paid) {
        setPendingPayment(null);
        setPaymentError(null);
        setNotice({
          text: `Your payment of ${formatNaira(pendingPayment.amountKobo)} is confirmed. Thank you for helping.`,
          tone: "info",
        });
        return;
      }
      if (result.status === "failed") {
        setPendingPayment(null);
        setPaymentError(null);
        setNotice({
          text:
            result.message ??
            "That payment was not completed. Open the contribution screen to try again with a fresh payment.",
          tone: "error",
        });
        return;
      }
      setNotice({
        text: result.message ?? "Your payment is still pending. Check again in a moment.",
        tone: "info",
      });
    } catch (thrown) {
      resultFeedback(false);
      const message =
        thrown instanceof Error && thrown.message.trim().length > 0
          ? thrown.message
          : "We could not check that payment. Please try again.";
      setNotice({ text: message, tone: "error" });
    } finally {
      setCheckingPayment(false);
    }
  }

  async function handleSignOut() {
    setBusy("signout");
    await signOut();
    setBusy(null);
    router.replace("/auth");
  }

  return (
    <Screen>
      <Text accessibilityRole="header" style={[styles.title, { color: palette.text }]}>
        Settings
      </Text>

      <OfflineBanner label="You are offline. Changes need a connection before they can be saved." />

      {!accountsAvailable ? (
        <Notice text="This app has no accounts yet. Settings appear here once this app is connected to a backend." />
      ) : sessionLoading ? (
        <Notice text="Checking your session…" />
      ) : !session ? (
        <EmptyState
          icon="settings-outline"
          title="Sign in to manage your settings"
          message="Your details, notification preferences and security options belong to your Helpr account."
          actionLabel="Sign in or create account"
          onAction={() => router.push("/auth")}
        />
      ) : loading ? (
        <Notice text="Loading your settings…" />
      ) : error ? (
        <>
          <Notice text={error} tone="error" />
          <Button
            label="Try again"
            variant="secondary"
            onPress={() => {
              setError(null);
              setLoading(true);
              void load();
            }}
          />
        </>
      ) : (
        <>
          {notice ? <Notice text={notice.text} tone={notice.tone} /> : null}

          {pendingPayment || paymentError ? (
            <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
              <Text style={[styles.sectionTitle, { color: palette.text }]}>Payment status</Text>
              {paymentError ? (
                <>
                  <Notice text={paymentError} tone="error" />
                  <Button
                    label="Try again"
                    variant="secondary"
                    busy={retryingPaymentCheck}
                    disabled={retryingPaymentCheck || busy !== null}
                    onPress={() => void retryPendingPaymentCheck()}
                  />
                </>
              ) : pendingPayment ? (
                <>
                  <Text style={[styles.hint, { color: palette.muted }]}>
                    {`A payment of ${formatNaira(pendingPayment.amountKobo)} has not been confirmed yet. If you closed checkout before paying, refresh to close it and start again.`}
                  </Text>
                  <Text style={[styles.rowTitle, { color: palette.text }]}>
                    {`Pending · ${formatNaira(pendingPayment.amountKobo)}`}
                  </Text>
                  <Text style={[styles.hint, { color: palette.muted }]}>
                    {`Reference ${pendingPayment.reference}`}
                  </Text>
                  <Button
                    label="Refresh payment status"
                    variant="secondary"
                    busy={checkingPayment}
                    disabled={checkingPayment || busy !== null}
                    onPress={() => void refreshPendingPayment()}
                  />
                </>
              ) : null}
            </View>
          ) : null}

          <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            <Text style={[styles.sectionTitle, { color: palette.text }]}>Your details</Text>
            <Text style={[styles.hint, { color: palette.muted }]}>
              {profile?.email || session.user.email}
              {profile?.role && profile.role !== "user" ? ` · ${profile.role.replace(/_/g, " ")}` : ""}
            </Text>
            <TextField
              label="First name"
              value={firstName}
              onChangeText={setFirstName}
              autoCapitalize="words"
              autoComplete="given-name"
            />
            <TextField
              label="Display name"
              value={displayName}
              onChangeText={setDisplayName}
              autoCapitalize="words"
            />
            <TextField
              label="Phone number"
              value={phone}
              onChangeText={setPhone}
              keyboardType="phone-pad"
              autoComplete="tel"
            />
            <TextField
              label="State"
              value={homeState}
              onChangeText={setHomeState}
              autoCapitalize="words"
            />
            <Text style={[styles.hint, { color: palette.muted }]}>
              Only your first name or approved display name ever appears on a request card.
            </Text>
            <Button
              label="Save details"
              busy={busy === "profile"}
              disabled={busy !== null}
              onPress={() => void saveProfile()}
            />
          </View>

          <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            <Text style={[styles.sectionTitle, { color: palette.text }]}>Notifications</Text>
            {TOGGLES.map((toggle) => (
              <ToggleRow
                key={toggle.key}
                label={toggle.label}
                hint={toggle.hint}
                value={preferences ? preferences[toggle.key] : DEFAULT_NOTIFICATION_SETTINGS[toggle.key]}
                onValueChange={(next) => void updateToggle(toggle.key, next)}
              />
            ))}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Open the notification inbox"
              hitSlop={8}
              onPress={() => {
                tapFeedback();
                router.push("/notifications");
              }}
              style={({ pressed }) => [styles.linkRow, pressed && styles.pressed]}
            >
              <Text style={[styles.linkText, { color: palette.primary }]}>Open your notification inbox</Text>
            </Pressable>
          </View>

          <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            <Text style={[styles.sectionTitle, { color: palette.text }]}>This phone</Text>
            <Text style={[styles.hint, { color: palette.muted }]}>
              Register this phone so Helpr can tell you when a bill you helped fund is settled or a refund needs you.
            </Text>
            {phoneConnected ? (
              <Text style={[styles.rowTitle, { color: palette.primary }]}>
                This phone is registered for notifications.
              </Text>
            ) : null}
            <Button
              label="Connect this phone"
              variant="secondary"
              busy={busy === "phone"}
              disabled={busy !== null}
              onPress={() => void connectPhone()}
            />
          </View>

          <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            <Text style={[styles.sectionTitle, { color: palette.text }]}>Support</Text>
            <Text style={[styles.hint, { color: palette.muted }]}>
              Questions about a contribution, a refund or a bill you submitted? The Helpr team can help.
            </Text>
            <Pressable
              accessibilityRole="link"
              accessibilityLabel={`Email Helpr support at ${SUPPORT_EMAIL}`}
              hitSlop={8}
              onPress={() => {
                tapFeedback();
                void Linking.openURL(`mailto:${SUPPORT_EMAIL}`);
              }}
              style={({ pressed }) => [styles.linkRow, pressed && styles.pressed]}
            >
              <Text style={[styles.linkText, { color: palette.primary }]}>{SUPPORT_EMAIL}</Text>
            </Pressable>
          </View>

          <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            <Text style={[styles.sectionTitle, { color: palette.text }]}>Session</Text>
            <Text style={[styles.hint, { color: palette.muted }]}>
              Signing out ends this session on this phone. Nothing is deleted from your account.
            </Text>
            <Button
              label="Sign out"
              variant="secondary"
              busy={busy === "signout"}
              disabled={busy !== null}
              onPress={() => void handleSignOut()}
            />
          </View>
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  title: { fontSize: 28, fontWeight: "700" },
  card: { borderWidth: 1, borderRadius: radius.lg, padding: spacing.md, gap: spacing.sm },
  sectionTitle: { fontSize: 18, fontWeight: "700" },
  rowTitle: { fontSize: 15, fontWeight: "600" },
  hint: { fontSize: 13, lineHeight: 19 },
  toggleRow: { flexDirection: "row", alignItems: "center", gap: spacing.md, paddingVertical: spacing.xs },
  toggleText: { flex: 1, gap: 2 },
  linkRow: { paddingVertical: spacing.xs },
  linkText: { fontSize: 15, fontWeight: "600" },
  pressed: { opacity: 0.7 },
});
