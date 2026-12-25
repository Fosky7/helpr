import { useCallback, useEffect, useState } from "react";
import { useLocalSearchParams, useRouter } from "expo-router";
import {
  ActivityIndicator,
  Image,
  Pressable,
  StyleSheet,
  Text,
  View,
  type DimensionValue,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { BillActions } from "@/components/bills/BillActions";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Notice } from "@/components/ui/Notice";
import { OfflineBanner } from "@/components/ui/OfflineBanner";
import { Screen } from "@/components/ui/Screen";
import { resultFeedback, tapFeedback } from "@/lib/device/haptics";
import {
  CATEGORY_ICONS,
  loadBillRequest,
  toggleSavedRequest,
  type BillDetail,
} from "@/lib/discover";
import { fundingPercent } from "@/lib/money";
import { cardViewFor, isOpenForHelp } from "@/lib/requests";
import { useSession } from "@/lib/session";
import { radius, spacing, type as typeScale, usePalette } from "@/lib/theme";

/**
 * One bill request's full public details. Reached from Discover, Saved and the
 * Home tab cards; it reads its own /bills/<id> address.
 */
export default function BillDetailScreen() {
  const palette = usePalette();
  const router = useRouter();
  const params = useLocalSearchParams<{ id?: string | string[] }>();
  const billId = Array.isArray(params.id) ? params.id[0] : params.id;

  const { session, accountsAvailable } = useSession();

  const [request, setRequest] = useState<BillDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saveBusy, setSaveBusy] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!billId) {
      setRequest(null);
      setError("That bill request link is not valid.");
      setLoading(false);
      return;
    }
    const result = await loadBillRequest(billId);
    setRequest(result.request);
    setError(result.error);
    setLoading(false);
  }, [billId]);

  useEffect(() => {
    if (!accountsAvailable) {
      setLoading(false);
      return;
    }
    void load();
  }, [accountsAvailable, load]);

  function goBack() {
    tapFeedback();
    if (router.canGoBack()) router.back();
    else router.replace("/");
  }

  async function toggleSave() {
    if (!request) return;
    if (!session) {
      router.push("/auth");
      return;
    }
    setSaveBusy(true);
    setSaveError(null);
    const nextSaved = !request.savedByMe;
    const result = await toggleSavedRequest(request.id, nextSaved);
    setSaveBusy(false);
    resultFeedback(!result.error);
    if (result.error) {
      setSaveError(result.error);
      return;
    }
    setRequest((current) => (current ? { ...current, savedByMe: nextSaved } : current));
  }

  const backRow = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Go back"
      hitSlop={8}
      onPress={goBack}
      style={styles.backRow}
    >
      <Ionicons name="chevron-back" size={20} color={palette.primary} />
      <Text style={[styles.backText, { color: palette.primary }]}>Back</Text>
    </Pressable>
  );

  if (!accountsAvailable) {
    return (
      <Screen>
        {backRow}
        <Notice text="This app has no backend yet. Bill details appear here once it is connected." />
      </Screen>
    );
  }

  if (loading) {
    return (
      <Screen>
        {backRow}
        <View style={styles.loading}>
          <ActivityIndicator color={palette.primary} />
          <Text style={[styles.loadingText, { color: palette.muted }]}>
            Loading this request…
          </Text>
        </View>
      </Screen>
    );
  }

  if (!request) {
    return (
      <Screen>
        {backRow}
        <OfflineBanner label="You are offline. This request will load once you reconnect." />
        <View
          style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}
        >
          <EmptyState
            icon="document-text-outline"
            title="This request could not be opened"
            message={error ?? "The bill request is no longer available."}
            actionLabel="Try again"
            onAction={() => {
              setLoading(true);
              setError(null);
              void load();
            }}
          />
        </View>
      </Screen>
    );
  }

  const view = cardViewFor(request);
  const canHelp = isOpenForHelp(request);
  const percent = fundingPercent(request.fundedKobo, request.targetKobo);
  const categoryIcon = (CATEGORY_ICONS[request.category] ?? CATEGORY_ICONS.other) as
    | "flash-outline"
    | "medkit-outline"
    | "school-outline"
    | "water-outline"
    | "home-outline"
    | "receipt-outline";

  const story =
    request.story?.trim() ||
    request.summary?.trim() ||
    "The requester has not shared a longer explanation. The details below are what Helpr verified.";

  const facts: { label: string; value: string }[] = [
    request.providerName ? { label: "Bill issuer", value: request.providerName } : null,
    request.state ? { label: "Location", value: request.state } : null,
    view.dueLabel ? { label: "Due", value: view.dueLabel } : null,
    view.submittedLabel ? { label: "Submitted", value: view.submittedLabel } : null,
    request.billReference ? { label: "Reference", value: request.billReference } : null,
    typeof request.contributorsCount === "number"
      ? {
          label: "People who helped",
          value: String(request.contributorsCount),
        }
      : null,
  ].filter((fact): fact is { label: string; value: string } => fact !== null);

  return (
    <Screen>
      {backRow}
      <OfflineBanner label="You are offline. These details may be out of date." />

      <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
        <View style={styles.personRow}>
          {view.avatarUrl ? (
            <Image
              source={{ uri: view.avatarUrl }}
              style={[styles.avatar, { backgroundColor: palette.sage }]}
              accessibilityLabel={`${view.displayName}'s profile photo`}
            />
          ) : (
            <View style={[styles.avatar, styles.avatarFallback, { backgroundColor: palette.sage }]}>
              <Text style={[styles.avatarText, { color: palette.primary }]}>{view.initials}</Text>
            </View>
          )}
          <View style={styles.personText}>
            <Text accessibilityRole="header" style={[styles.name, { color: palette.text }]}>
              {view.displayName}
            </Text>
            <Text style={[styles.status, { color: palette.muted }]}>{view.statusLabel}</Text>
          </View>
        </View>

        <View style={styles.chipRow}>
          <View style={[styles.chip, { backgroundColor: palette.sage }]}>
            <Ionicons name={categoryIcon} size={14} color={palette.primary} />
            <Text style={[styles.chipText, { color: palette.primary }]}>{view.categoryLabel}</Text>
          </View>
          <View
            style={[
              styles.chip,
              { backgroundColor: palette.background, borderColor: palette.border, borderWidth: 1 },
            ]}
          >
            <Ionicons
              name={view.verified ? "shield-checkmark" : "time-outline"}
              size={14}
              color={view.verified ? palette.primary : palette.muted}
            />
            <Text
              style={[styles.chipText, { color: view.verified ? palette.primary : palette.muted }]}
            >
              {view.verificationLabel}
            </Text>
          </View>
        </View>

        <Text style={[styles.sectionLabel, { color: palette.muted }]}>The story</Text>
        <Text style={[styles.story, { color: palette.text }]}>{story}</Text>
      </View>

      <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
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
              { backgroundColor: palette.primary, width: `${percent}%` as DimensionValue },
            ]}
          />
        </View>
        <Text style={[styles.progressLabel, { color: palette.muted }]}>
          {`${percent}% of this bill has been covered`}
        </Text>
      </View>

      {facts.length > 0 ? (
        <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
          <Text style={[styles.sectionLabel, { color: palette.muted }]}>Verified details</Text>
          {facts.map((fact) => (
            <View key={fact.label} style={styles.factRow}>
              <Text style={[styles.factLabel, { color: palette.muted }]}>{fact.label}</Text>
              <Text style={[styles.factValue, { color: palette.text }]}>{fact.value}</Text>
            </View>
          ))}
        </View>
      ) : null}

      {request.isMine ? (
        <Notice text="This is your own request. Helpr pays the bill issuer directly once it is fully funded." />
      ) : null}

      {saveError ? <Notice text={saveError} tone="error" /> : null}

      <View style={styles.actions}>
        {canHelp && !request.isMine ? (
          <Button
            label={`Give towards this bill`}
            onPress={() => router.push({ pathname: "/contribute", params: { billId: request.id } })}
          />
        ) : (
          <Notice
            text={
              request.isMine
                ? "No action needed from you here — we will tell you when it is settled."
                : view.statusLabel
            }
          />
        )}
        {!request.isMine ? (
          <Button
            label={request.savedByMe ? "Saved for later" : "Save for later"}
            variant="secondary"
            busy={saveBusy}
            onPress={() => void toggleSave()}
          />
        ) : null}
      </View>

      <BillActions
        billId={request.id}
        requesterName={view.displayName}
        categoryLabel={view.categoryLabel}
        remainingLabel={view.remainingLabel}
        isExample={request.isExample === true}
        signedIn={Boolean(session)}
        onSignInRequired={() => router.push("/auth")}
      />

      <Text style={[styles.footnote, { color: palette.muted }]}>
        Helpr never shares identity documents, phone numbers or account numbers. Payments go directly
        to the bill issuer.
      </Text>
    </Screen>
  );
}

const styles = StyleSheet.create({
  backRow: { flexDirection: "row", alignItems: "center", gap: 2, alignSelf: "flex-start" },
  backText: { fontSize: 15, fontWeight: "600" },
  loading: { alignItems: "center", gap: spacing.sm, paddingVertical: spacing.xl },
  loadingText: { fontSize: typeScale.small },
  card: {
    borderWidth: 1,
    borderRadius: radius.lg,
    padding: spacing.md,
    gap: spacing.sm,
  },
  personRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  avatar: { width: 52, height: 52, borderRadius: 26 },
  avatarFallback: { alignItems: "center", justifyContent: "center" },
  avatarText: { fontSize: 18, fontWeight: "700" },
  personText: { flex: 1, gap: 2 },
  name: { fontSize: typeScale.heading, fontWeight: "700" },
  status: { fontSize: typeScale.small },
  chipRow: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
    borderRadius: radius.sm,
  },
  chipText: { fontSize: 12, fontWeight: "600" },
  sectionLabel: { fontSize: 12, fontWeight: "700", letterSpacing: 0.4, textTransform: "uppercase" },
  story: { fontSize: typeScale.body, lineHeight: 23 },
  amountRow: { flexDirection: "row", gap: spacing.sm },
  amountCell: { flex: 1, gap: 2 },
  amountLabel: { fontSize: 12 },
  amountValue: { fontSize: 15, fontWeight: "700" },
  progressTrack: { height: 8, borderRadius: 4, overflow: "hidden" },
  progressFill: { height: 8, borderRadius: 4 },
  progressLabel: { fontSize: 12 },
  factRow: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: spacing.sm },
  factLabel: { fontSize: 13 },
  factValue: { flex: 1, fontSize: 13, fontWeight: "600", textAlign: "right" },
  actions: { gap: spacing.sm },
  footnote: { fontSize: 12, lineHeight: 18 },
});
