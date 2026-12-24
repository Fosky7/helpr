import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { Screen } from "@/components/ui/Screen";
import { Button } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Notice";
import { SettlementEvidence } from "@/components/bills/SettlementEvidence";
import { formatNaira } from "@/lib/contributions";
import { loadMyProfile, type MyProfile } from "@/lib/profile";
import { tapFeedback } from "@/lib/device/haptics";
import { radius, spacing, usePalette } from "@/lib/theme";
import {
  approveSettlement,
  cancelSettlement,
  createSettlement,
  listFundedBillsAwaitingSettlement,
  listSettlements,
  listVerifiedIssuers,
  loadSettlementEvents,
  markSettlementFailed,
  markSettlementPaidOut,
  markSettlementProcessing,
  settlementStatusHint,
  settlementStatusLabel,
  type FundedBillAwaitingSettlement,
  type Settlement,
  type SettlementEvent,
  type SettlementStatus,
  type VerifiedIssuer,
} from "@/lib/settlement";

const FILTERS: { value: SettlementStatus | "all"; label: string }[] = [
  { value: "all", label: "All" },
  { value: "pending", label: "Waiting" },
  { value: "approved", label: "Approved" },
  { value: "processing", label: "Processing" },
  { value: "paid_out", label: "Settled" },
  { value: "failed", label: "Failed" },
  { value: "cancelled", label: "Cancelled" },
];

function categoryLabel(category: string): string {
  switch (category) {
    case "electricity":
      return "Electricity";
    case "healthcare":
      return "Healthcare";
    case "education":
      return "Education";
    case "water":
      return "Water";
    case "rent":
      return "Rent";
    default:
      return "Essential bill";
  }
}

function shortDate(value: string | null): string {
  if (!value) return "—";
  return new Date(value).toLocaleDateString("en-NG", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function statusTone(status: SettlementStatus): "calm" | "urgent" | "done" {
  if (status === "failed" || status === "cancelled") return "urgent";
  if (status === "paid_out") return "done";
  return "calm";
}

export default function AdminSettlementsScreen() {
  const palette = usePalette();

  const [profile, setProfile] = useState<MyProfile | null>(null);
  const [checking, setChecking] = useState(true);

  const [settlements, setSettlements] = useState<Settlement[]>([]);
  const [fundedBills, setFundedBills] = useState<FundedBillAwaitingSettlement[]>([]);
  const [issuers, setIssuers] = useState<VerifiedIssuer[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [filter, setFilter] = useState<SettlementStatus | "all">("all");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [expandedBillId, setExpandedBillId] = useState<string | null>(null);
  const [selectedIssuer, setSelectedIssuer] = useState<Record<string, string>>({});
  const [note, setNote] = useState("");
  const [transferRef, setTransferRef] = useState("");
  const [events, setEvents] = useState<SettlementEvent[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);

  const isAdmin = profile?.role === "admin";

  useEffect(() => {
    let active = true;
    void (async () => {
      const result = await loadMyProfile();
      if (!active) return;
      setProfile(result.profile);
      setChecking(false);
    })();
    return () => {
      active = false;
    };
  }, []);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    const [settled, bills, issuerList] = await Promise.all([
      listSettlements(filter === "all" ? undefined : filter),
      listFundedBillsAwaitingSettlement(),
      listVerifiedIssuers(),
    ]);
    setSettlements(settled.settlements);
    setFundedBills(bills.bills);
    setIssuers(issuerList.issuers);
    setError(settled.error ?? bills.error ?? issuerList.error);
    setLoading(false);
  }, [filter]);

  useEffect(() => {
    if (!isAdmin) return;
    void refresh();
  }, [isAdmin, refresh]);

  const loadEvents = useCallback(async (settlementId: string) => {
    const result = await loadSettlementEvents(settlementId);
    if (!result.error) setEvents(result.events);
  }, []);

  function toggleSettlement(item: Settlement) {
    tapFeedback();
    setActionMessage(null);
    setNote("");
    setTransferRef("");
    setEvents([]);
    if (expandedId === item.id) {
      setExpandedId(null);
      return;
    }
    setExpandedId(item.id);
    void loadEvents(item.id);
  }

  async function runAction(key: string, action: () => Promise<{ error: string | null }>) {
    if (busy) return;
    tapFeedback();
    setBusy(key);
    setActionMessage(null);
    const result = await action();
    setBusy(null);
    if (result.error) {
      setActionMessage(result.error);
      return;
    }
    setNote("");
    setTransferRef("");
    await refresh();
    if (expandedId) await loadEvents(expandedId);
  }

  const visible = useMemo(() => settlements, [settlements]);

  if (checking) {
    return (
      <Screen>
        <View style={styles.centered}>
          <ActivityIndicator color={palette.primary} />
          <Text style={[styles.muted, { color: palette.muted }]}>Checking your access…</Text>
        </View>
      </Screen>
    );
  }

  if (!isAdmin) {
    return (
      <Screen>
        <View style={styles.headerRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Go back"
            onPress={() => router.back()}
            hitSlop={10}
            style={[styles.back, { backgroundColor: palette.surface, borderColor: palette.border }]}
          >
            <Ionicons name="chevron-back" size={20} color={palette.text} />
          </Pressable>
          <Text accessibilityRole="header" style={[styles.title, { color: palette.text }]}>
            Settlements
          </Text>
        </View>
        <Notice text="Only Helpr administrators can review bill settlements." tone="error" />
      </Screen>
    );
  }

  return (
    <Screen>
      <View style={styles.headerRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Go back"
          onPress={() => {
            tapFeedback();
            router.back();
          }}
          hitSlop={10}
          style={[styles.back, { backgroundColor: palette.surface, borderColor: palette.border }]}
        >
          <Ionicons name="chevron-back" size={20} color={palette.text} />
        </Pressable>
        <Text accessibilityRole="header" style={[styles.title, { color: palette.text }]}>
          Settlements
        </Text>
      </View>

      <Text style={[styles.intro, { color: palette.muted }]}>
        Helpr only pays a verified bill issuer. A fully funded bill is not settled until the transfer
        is confirmed and evidence is attached.
      </Text>

      {error ? <Notice text={error} tone="error" /> : null}
      {actionMessage ? <Notice text={actionMessage} tone="error" /> : null}

      <View style={styles.filters}>
        {FILTERS.map((option) => {
          const selected = option.value === filter;
          return (
            <Pressable
              key={option.value}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              accessibilityLabel={`Show ${option.label.toLowerCase()} settlements`}
              onPress={() => {
                tapFeedback();
                setFilter(option.value);
              }}
              style={[
                styles.filterChip,
                {
                  backgroundColor: selected ? palette.primary : palette.surface,
                  borderColor: selected ? palette.primary : palette.border,
                },
              ]}
            >
              <Text style={[styles.filterText, { color: selected ? palette.onPrimary : palette.text }]}>
                {option.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <View style={styles.sectionHeader}>
        <Text style={[styles.sectionTitle, { color: palette.text }]}>Settlement queue</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Refresh settlements"
          onPress={() => {
            tapFeedback();
            void refresh();
          }}
          style={[styles.refresh, { backgroundColor: palette.surface, borderColor: palette.border }]}
        >
          <Ionicons name="refresh" size={16} color={palette.text} />
        </Pressable>
      </View>

      {loading ? (
        <View style={styles.centered}>
          <ActivityIndicator color={palette.primary} />
        </View>
      ) : visible.length === 0 ? (
        <View style={[styles.emptyCard, { backgroundColor: palette.surface, borderColor: palette.border }]}>
          <Ionicons name="receipt-outline" size={28} color={palette.muted} />
          <Text style={[styles.emptyTitle, { color: palette.text }]}>Nothing in this queue</Text>
          <Text style={[styles.muted, { color: palette.muted }]}>
            {filter === "all"
              ? "No settlement has been opened yet. Start one below when a bill is fully funded."
              : `There are no ${filter.replace("_", " ")} settlements right now.`}
          </Text>
        </View>
      ) : (
        <View style={styles.list}>
          {visible.map((item) => {
            const open = expandedId === item.id;
            const tone = statusTone(item.status);
            const badgeColor =
              tone === "urgent" ? palette.danger : tone === "done" ? palette.primary : palette.muted;
            return (
              <View
                key={item.id}
                style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Settlement for ${item.issuerName}, ${formatNaira(item.amountKobo)}, ${settlementStatusLabel(item.status)}`}
                  onPress={() => toggleSettlement(item)}
                  style={styles.cardHead}
                >
                  <View style={styles.cardHeadText}>
                    <Text style={[styles.issuer, { color: palette.text }]}>{item.issuerName}</Text>
                    <Text style={[styles.muted, { color: palette.muted }]}>
                      {categoryLabel(item.issuerCategory)} · {formatNaira(item.amountKobo)}
                    </Text>
                    <Text style={[styles.badge, { color: badgeColor }]}>
                      {settlementStatusLabel(item.status)}
                    </Text>
                  </View>
                  <Ionicons name={open ? "chevron-up" : "chevron-down"} size={18} color={palette.muted} />
                </Pressable>

                {open ? (
                  <View style={styles.details}>
                    <Text style={[styles.hint, { color: palette.muted }]}>
                      {settlementStatusHint(item.status)}
                    </Text>
                    <Text style={[styles.meta, { color: palette.muted }]}>
                      Opened {shortDate(item.createdAt)} · Approved {shortDate(item.approvedAt)} ·
                      Settled {shortDate(item.paidOutAt)}
                    </Text>
                    {item.transferReference ? (
                      <Text style={[styles.meta, { color: palette.muted }]}>
                        Transfer reference: {item.transferReference}
                      </Text>
                    ) : null}
                    {item.failureReason ? (
                      <Text style={[styles.meta, { color: palette.danger }]}>
                        Reason: {item.failureReason}
                      </Text>
                    ) : null}

                    <SettlementEvidence settlementId={item.id} />

                    {item.status === "pending" || item.status === "failed" ? (
                      <>
                        <Text style={[styles.label, { color: palette.text }]}>Decision note (optional)</Text>
                        <TextInput
                          value={note}
                          onChangeText={setNote}
                          placeholder="Why is this payout being approved?"
                          placeholderTextColor={palette.muted}
                          accessibilityLabel="Settlement decision note"
                          style={[
                            styles.input,
                            { color: palette.text, borderColor: palette.border, backgroundColor: palette.background },
                          ]}
                        />
                        <Button
                          label={item.status === "failed" ? "Approve retry" : "Approve payout"}
                          busy={busy === `approve-${item.id}`}
                          disabled={busy !== null}
                          onPress={() => {
                            void runAction(`approve-${item.id}`, () =>
                              approveSettlement(item.id, note),
                            );
                          }}
                        />
                      </>
                    ) : null}

                    {item.status === "approved" ? (
                      <>
                        <Text style={[styles.label, { color: palette.text }]}>
                          Paystack transfer reference or code
                        </Text>
                        <TextInput
                          value={transferRef}
                          onChangeText={setTransferRef}
                          placeholder="TRF_xxxxxxxx or trf_xxxxxxxx"
                          placeholderTextColor={palette.muted}
                          autoCapitalize="none"
                          accessibilityLabel="Paystack transfer reference"
                          style={[
                            styles.input,
                            { color: palette.text, borderColor: palette.border, backgroundColor: palette.background },
                          ]}
                        />
                        <Button
                          label="Mark transfer sent"
                          busy={busy === `process-${item.id}`}
                          disabled={busy !== null}
                          onPress={() => {
                            const clean = transferRef.trim();
                            void runAction(`process-${item.id}`, () =>
                              markSettlementProcessing({
                                settlementId: item.id,
                                transferReference: clean.startsWith("trf_") ? null : clean || null,
                                transferCode: clean.startsWith("trf_") ? clean : null,
                              }),
                            );
                          }}
                        />
                      </>
                    ) : null}

                    {item.status === "processing" ? (
                      <View style={styles.inlineActions}>
                        <Button
                          label="Issuer confirmed — bill settled"
                          busy={busy === `paid-${item.id}`}
                          disabled={busy !== null}
                          onPress={() => {
                            void runAction(`paid-${item.id}`, () =>
                              markSettlementPaidOut(item.id).then((r) => ({ error: r.error })),
                            );
                          }}
                        />
                        <Text style={[styles.label, { color: palette.text }]}>Failure reason</Text>
                        <TextInput
                          value={note}
                          onChangeText={setNote}
                          placeholder="e.g. Issuer account could not receive the transfer"
                          placeholderTextColor={palette.muted}
                          accessibilityLabel="Transfer failure reason"
                          style={[
                            styles.input,
                            { color: palette.text, borderColor: palette.border, backgroundColor: palette.background },
                          ]}
                        />
                        <Button
                          label="Mark transfer failed"
                          variant="secondary"
                          busy={busy === `fail-${item.id}`}
                          disabled={busy !== null}
                          onPress={() => {
                            void runAction(`fail-${item.id}`, () =>
                              markSettlementFailed(item.id, note).then((r) => ({ error: r.error })),
                            );
                          }}
                        />
                      </View>
                    ) : null}

                    {item.status === "pending" ||
                    item.status === "approved" ||
                    item.status === "failed" ? (
                      <>
                        <Text style={[styles.label, { color: palette.text }]}>Cancel reason</Text>
                        <TextInput
                          value={note}
                          onChangeText={setNote}
                          placeholder="e.g. Duplicate bill detected during review"
                          placeholderTextColor={palette.muted}
                          accessibilityLabel="Cancellation reason"
                          style={[
                            styles.input,
                            { color: palette.text, borderColor: palette.border, backgroundColor: palette.background },
                          ]}
                        />
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel="Cancel this settlement"
                          accessibilityState={{ disabled: busy !== null }}
                          disabled={busy !== null}
                          onPress={() => {
                            void runAction(`cancel-${item.id}`, () =>
                              cancelSettlement(item.id, note).then((r) => ({ error: r.error })),
                            );
                          }}
                          style={({ pressed }) => [
                            styles.dangerButton,
                            { borderColor: palette.danger },
                            (pressed || busy !== null) && styles.dimmed,
                          ]}
                        >
                          <Text style={[styles.dangerText, { color: palette.danger }]}>
                            Cancel settlement
                          </Text>
                        </Pressable>
                      </>
                    ) : null}

                    {events.length > 0 ? (
                      <View style={styles.history}>
                        <Text style={[styles.label, { color: palette.text }]}>History</Text>
                        {events.slice(0, 5).map((event) => (
                          <Text key={event.id} style={[styles.meta, { color: palette.muted }]}>
                            {shortDate(event.createdAt)} · {event.actorRole} ·{" "}
                            {event.fromStatus ? `${event.fromStatus} → ` : ""}
                            {event.toStatus}
                            {event.reason ? ` — ${event.reason}` : ""}
                          </Text>
                        ))}
                      </View>
                    ) : null}
                  </View>
                ) : null}
              </View>
            );
          })}
        </View>
      )}

      <Text style={[styles.sectionTitle, { color: palette.text }]}>Fully funded bills without a settlement</Text>
      {fundedBills.length === 0 ? (
        <Text style={[styles.muted, { color: palette.muted }]}>
          Every fully funded bill already has a settlement record.
        </Text>
      ) : (
        <View style={styles.list}>
          {fundedBills.map((bill) => {
            const open = expandedBillId === bill.id;
            const matching = issuers.filter((issuer) => issuer.category === bill.category);
            const options = matching.length > 0 ? matching : issuers;
            const chosen = selectedIssuer[bill.id] ?? null;
            return (
              <View
                key={bill.id}
                style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Fully funded ${categoryLabel(bill.category)} bill for ${formatNaira(bill.amountKobo)}`}
                  onPress={() => {
                    tapFeedback();
                    setActionMessage(null);
                    setExpandedBillId(open ? null : bill.id);
                  }}
                  style={styles.cardHead}
                >
                  <View style={styles.cardHeadText}>
                    <Text style={[styles.issuer, { color: palette.text }]}>
                      {categoryLabel(bill.category)} · {formatNaira(bill.amountKobo)}
                    </Text>
                    <Text style={[styles.muted, { color: palette.muted }]}>
                      {bill.displayName ?? "Requester"} · funded {shortDate(bill.fundedAt)}
                    </Text>
                  </View>
                  <Ionicons name={open ? "chevron-up" : "chevron-down"} size={18} color={palette.muted} />
                </Pressable>

                {open ? (
                  <View style={styles.details}>
                    <Text style={[styles.label, { color: palette.text }]}>Pay the verified issuer</Text>
                    {options.length === 0 ? (
                      <Text style={[styles.muted, { color: palette.muted }]}>
                        No verified issuer is registered for this category yet. Add and verify the
                        issuer first.
                      </Text>
                    ) : (
                      <View style={styles.filters}>
                        {options.map((issuer) => {
                          const selected = chosen === issuer.id;
                          return (
                            <Pressable
                              key={issuer.id}
                              accessibilityRole="button"
                              accessibilityLabel={`Pay ${issuer.name}`}
                              accessibilityState={{ selected }}
                              onPress={() => {
                                tapFeedback();
                                setSelectedIssuer((prev) => ({ ...prev, [bill.id]: issuer.id }));
                              }}
                              style={[
                                styles.filterChip,
                                {
                                  backgroundColor: selected ? palette.primary : palette.background,
                                  borderColor: selected ? palette.primary : palette.border,
                                },
                              ]}
                            >
                              <Text
                                style={[
                                  styles.filterText,
                                  { color: selected ? palette.onPrimary : palette.text },
                                ]}
                              >
                                {issuer.name}
                              </Text>
                            </Pressable>
                          );
                        })}
                      </View>
                    )}
                    <Button
                      label="Open settlement"
                      busy={busy === `create-${bill.id}`}
                      disabled={busy !== null || !chosen}
                      onPress={() => {
                        if (!chosen) return;
                        void runAction(`create-${bill.id}`, () =>
                          createSettlement({ billRequestId: bill.id, issuerId: chosen }).then((r) => ({
                            error: r.error,
                          })),
                        );
                      }}
                    />
                  </View>
                ) : null}
              </View>
            );
          })}
        </View>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  centered: { alignItems: "center", justifyContent: "center", paddingVertical: spacing.lg, gap: spacing.sm },
  headerRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  back: {
    width: 40,
    height: 40,
    borderRadius: radius.md,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  title: { fontSize: 22, fontWeight: "700" },
  intro: { fontSize: 14, lineHeight: 20 },
  filters: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs },
  filterChip: { borderWidth: 1, borderRadius: radius.sm, paddingHorizontal: spacing.sm, paddingVertical: 6 },
  filterText: { fontSize: 13, fontWeight: "600" },
  sectionHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  sectionTitle: { fontSize: 16, fontWeight: "700" },
  refresh: {
    width: 36,
    height: 36,
    borderRadius: radius.md,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  emptyCard: {
    borderWidth: 1,
    borderRadius: radius.lg,
    padding: spacing.lg,
    alignItems: "center",
    gap: spacing.xs,
  },
  emptyTitle: { fontSize: 16, fontWeight: "700" },
  list: { gap: spacing.sm },
  card: { borderWidth: 1, borderRadius: radius.lg, overflow: "hidden" },
  cardHead: { flexDirection: "row", alignItems: "center", gap: spacing.sm, padding: spacing.md },
  cardHeadText: { flex: 1, gap: 2 },
  issuer: { fontSize: 15, fontWeight: "700" },
  muted: { fontSize: 13, lineHeight: 19 },
  badge: { fontSize: 12, fontWeight: "700" },
  details: { paddingHorizontal: spacing.md, paddingBottom: spacing.md, gap: spacing.sm },
  hint: { fontSize: 13, lineHeight: 19 },
  meta: { fontSize: 12, lineHeight: 17 },
  label: { fontSize: 13, fontWeight: "600" },
  input: {
    minHeight: 44,
    borderWidth: 1,
    borderRadius: radius.md,
    paddingHorizontal: spacing.sm,
    fontSize: 14,
  },
  inlineActions: { gap: spacing.sm },
  dangerButton: {
    minHeight: 44,
    borderRadius: radius.md,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  dangerText: { fontSize: 14, fontWeight: "700" },
  dimmed: { opacity: 0.55 },
  history: { gap: 2, marginTop: spacing.xs },
});
