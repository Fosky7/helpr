/**
 * Helpr: the donor's own contribution activity and receipts.
 *
 * Reads the signed-in donor's contributions, their payment attempts and their
 * auditable status history from the shared backend. Nothing here is the
 * authority for payment status or settlement: every value shown comes from the
 * server rows, and a contribution only counts as paid once its server status
 * says so.
 */

import { requireBackend } from "@/lib/backend";
import { formatNaira } from "@/lib/money";
import { readErrorText, reportFailure, reportNetworkReachable } from "@/lib/network";

export type ContributionStatus =
  | "initiated"
  | "awaiting_payment"
  | "paid_verified"
  | "settlement_pending"
  | "settled"
  | "failed"
  | "refund_pending"
  | "refunded"
  | "under_investigation";

export type StatusTone = "positive" | "pending" | "negative" | "neutral";

export interface ActivityContribution {
  id: string;
  billRequestId: string;
  amountKobo: number;
  feeKobo: number;
  totalChargedKobo: number;
  currency: string;
  status: ContributionStatus;
  paidAt: string | null;
  verifiedAt: string | null;
  settledAt: string | null;
  refundedKobo: number;
  failureReason: string | null;
  createdAt: string;
  updatedAt: string;
  reference: string | null;
  billTitle: string | null;
  billCategory: string | null;
  billIssuer: string | null;
}

export interface ContributionEvent {
  id: string;
  fromStatus: ContributionStatus | null;
  toStatus: ContributionStatus;
  actorRole: string;
  reason: string | null;
  createdAt: string;
}

export interface PaymentAttemptSummary {
  id: string;
  reference: string;
  status: string;
  amountKobo: number;
  channel: string | null;
  createdAt: string;
  paidAt: string | null;
}

export interface ActivityReceipt {
  contribution: ActivityContribution;
  events: ContributionEvent[];
  attempts: PaymentAttemptSummary[];
}

export interface BillSummary {
  title: string | null;
  category: string | null;
  issuer: string | null;
}

const CONTRIBUTION_COLUMNS =
  "id, bill_request_id, amount_kobo, fee_kobo, total_charged_kobo, currency, status, paid_at, verified_at, settled_at, refunded_kobo, failure_reason, created_at, updated_at";

const ATTEMPT_COLUMNS =
  "id, contribution_id, reference, status, amount_kobo, channel, created_at, paid_at";

const EVENT_COLUMNS =
  "id, contribution_id, from_status, to_status, actor_role, reason, created_at";

interface ContributionRow {
  id: string;
  bill_request_id: string;
  amount_kobo: number;
  fee_kobo: number;
  total_charged_kobo: number;
  currency: string;
  status: ContributionStatus;
  paid_at: string | null;
  verified_at: string | null;
  settled_at: string | null;
  refunded_kobo: number;
  failure_reason: string | null;
  created_at: string;
  updated_at: string;
}

interface AttemptRow {
  id: string;
  contribution_id: string;
  reference: string;
  status: string;
  amount_kobo: number;
  channel: string | null;
  created_at: string;
  paid_at: string | null;
}

interface EventRow {
  id: string;
  contribution_id: string;
  from_status: ContributionStatus | null;
  to_status: ContributionStatus;
  actor_role: string;
  reason: string | null;
  created_at: string;
}

function messageOf(error: unknown): string {
  if (error && typeof error === "object" && "message" in error) {
    const text = String((error as { message?: unknown }).message ?? "");
    if (text.trim()) return text;
  }
  if (typeof error === "string" && error.trim()) return error;
  return "Something went wrong. Check your connection and try again.";
}

function toNumber(value: unknown): number {
  const numeric = typeof value === "number" ? value : Number(value);
  return Number.isFinite(numeric) ? Math.trunc(numeric) : 0;
}

function firstText(row: Record<string, unknown>, keys: string[]): string | null {
  for (const key of keys) {
    const value = row[key];
    if (typeof value === "string" && value.trim().length > 0) return value.trim();
  }
  return null;
}

async function currentUserId(): Promise<string | null> {
  try {
    const { data, error } = await requireBackend().auth.getUser();
    if (error) return null;
    return data.user?.id ?? null;
  } catch {
    return null;
  }
}

/**
 * Bill titles and categories for receipts. Read defensively: if the public
 * bill view is not readable for any reason the receipt still renders with the
 * contribution details alone, never with invented bill information.
 */
async function loadBillSummaries(ids: string[]): Promise<Map<string, BillSummary>> {
  const map = new Map<string, BillSummary>();
  const unique = [...new Set(ids.filter((id) => typeof id === "string" && id.length > 0))];
  if (unique.length === 0) return map;
  try {
    const { data, error } = await requireBackend()
      .from("bill_requests")
      .select("*")
      .in("id", unique);
    if (error || !data) return map;
    for (const raw of data as unknown as Record<string, unknown>[]) {
      const id = typeof raw.id === "string" ? raw.id : null;
      if (!id) continue;
      map.set(id, {
        title: firstText(raw, ["title", "public_title", "headline", "need_summary", "summary"]),
        category: firstText(raw, ["category", "bill_category", "category_label"]),
        issuer: firstText(raw, ["issuer", "bill_issuer", "provider", "service_provider"]),
      });
    }
  } catch {
    // Bill details are optional on a receipt.
  }
  return map;
}

async function loadLatestReferences(ids: string[]): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  const unique = [...new Set(ids.filter((id) => typeof id === "string" && id.length > 0))];
  if (unique.length === 0) return map;
  try {
    const { data, error } = await requireBackend()
      .from("payment_attempts")
      .select(ATTEMPT_COLUMNS)
      .in("contribution_id", unique)
      .order("created_at", { ascending: false });
    if (error || !data) return map;
    for (const raw of data as unknown as AttemptRow[]) {
      if (map.has(raw.contribution_id)) continue;
      // A verified (paid) reference is the most useful one to keep.
      if (raw.reference) map.set(raw.contribution_id, raw.reference);
    }
  } catch {
    // A missing reference never hides the contribution itself.
  }
  return map;
}

function toContribution(
  row: ContributionRow,
  bill: BillSummary | null,
  reference: string | null,
): ActivityContribution {
  return {
    id: row.id,
    billRequestId: row.bill_request_id,
    amountKobo: toNumber(row.amount_kobo),
    feeKobo: toNumber(row.fee_kobo),
    totalChargedKobo: toNumber(row.total_charged_kobo),
    currency: row.currency ?? "NGN",
    status: row.status,
    paidAt: row.paid_at,
    verifiedAt: row.verified_at,
    settledAt: row.settled_at,
    refundedKobo: toNumber(row.refunded_kobo),
    failureReason: row.failure_reason,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    reference,
    billTitle: bill?.title ?? null,
    billCategory: bill?.category ?? null,
    billIssuer: bill?.issuer ?? null,
  };
}

function toAttempt(row: AttemptRow): PaymentAttemptSummary {
  return {
    id: row.id,
    reference: row.reference,
    status: row.status,
    amountKobo: toNumber(row.amount_kobo),
    channel: row.channel,
    createdAt: row.created_at,
    paidAt: row.paid_at,
  };
}

function toEvent(row: EventRow): ContributionEvent {
  return {
    id: row.id,
    fromStatus: row.from_status,
    toStatus: row.to_status,
    actorRole: row.actor_role,
    reason: row.reason,
    createdAt: row.created_at,
  };
}

/** What an activity read actually produced, so a screen never guesses. */
export type ActivityState = "signed-out" | "ready" | "error";

export interface ActivityResult {
  /** "signed-out" → ask to sign in, "ready" → possibly zero rows, "error" → retry. */
  state: ActivityState;
  items: ActivityContribution[];
  error: string | null;
}

/** Guarantees newest-first order even if the server ordering changes. */
function sortNewestFirst(items: ActivityContribution[]): ActivityContribution[] {
  return [...items].sort((a, b) => {
    const aTime = new Date(a.createdAt).getTime();
    const bTime = new Date(b.createdAt).getTime();
    const safeA = Number.isFinite(aTime) ? aTime : 0;
    const safeB = Number.isFinite(bTime) ? bTime : 0;
    return safeB - safeA;
  });
}

/**
 * Reads the signed-in donor's contributions with an explicit outcome.
 *
 * A failed read (permission, network, timeout) is reported as "error" and is
 * never collapsed into an empty list. Only a genuine connectivity loss raises
 * the offline banner: any other failure is reported as a failed read.
 */
export async function loadActivity(limit = 60): Promise<ActivityResult> {
  try {
    const userId = await currentUserId();
    if (!userId) return { state: "signed-out", items: [], error: null };

    const { data, error } = await requireBackend()
      .from("contributions")
      .select(CONTRIBUTION_COLUMNS)
      .eq("donor_id", userId)
      .order("created_at", { ascending: false })
      .limit(limit);

    if (error) {
      reportFailure(error);
      return { state: "error", items: [], error: readErrorText(error) };
    }

    const rows = (data ?? []) as unknown as ContributionRow[];
    if (rows.length === 0) {
      reportNetworkReachable();
      return { state: "ready", items: [], error: null };
    }

    const [bills, references] = await Promise.all([
      loadBillSummaries(rows.map((row) => row.bill_request_id)),
      loadLatestReferences(rows.map((row) => row.id)),
    ]);

    const items = sortNewestFirst(
      rows.map((row) =>
        toContribution(
          row,
          bills.get(row.bill_request_id) ?? null,
          references.get(row.id) ?? null,
        ),
      ),
    );
    reportNetworkReachable();
    return { state: "ready", items, error: null };
  } catch (error) {
    reportFailure(error);
    return { state: "error", items: [], error: readErrorText(error) };
  }
}

/** The signed-in donor's contributions, newest first. */
export async function listMyContributions(
  limit = 60,
): Promise<{ items: ActivityContribution[]; error: string | null }> {
  const result = await loadActivity(limit);
  if (result.state === "error") return { items: [], error: result.error };
  return { items: result.items, error: null };
}

/** One contribution with its payment attempts and full status history. */
export async function loadContributionReceipt(
  id: string,
): Promise<{ receipt: ActivityReceipt | null; error: string | null }> {
  try {
    const trimmed = (id ?? "").trim();
    if (!/^[0-9a-fA-F-]{8,64}$/.test(trimmed)) {
      return { receipt: null, error: "That receipt link is not valid." };
    }

    const userId = await currentUserId();
    if (!userId) return { receipt: null, error: "Sign in to view this receipt." };

    const supabase = requireBackend();
    const { data, error } = await supabase
      .from("contributions")
      .select(CONTRIBUTION_COLUMNS)
      .eq("id", trimmed)
      .maybeSingle();

    if (error) return { receipt: null, error: messageOf(error) };
    if (!data) return { receipt: null, error: null };

    const row = data as unknown as ContributionRow;

    const [bills, attemptsResult, eventsResult] = await Promise.all([
      loadBillSummaries([row.bill_request_id]),
      supabase
        .from("payment_attempts")
        .select(ATTEMPT_COLUMNS)
        .eq("contribution_id", row.id)
        .order("created_at", { ascending: false }),
      supabase
        .from("contribution_events")
        .select(EVENT_COLUMNS)
        .eq("contribution_id", row.id)
        .order("created_at", { ascending: true }),
    ]);

    const attempts = ((attemptsResult.data ?? []) as unknown as AttemptRow[]).map(toAttempt);
    const events = ((eventsResult.data ?? []) as unknown as EventRow[]).map(toEvent);
    const reference =
      attempts.find((attempt) => attempt.status === "paid")?.reference ??
      attempts[0]?.reference ??
      null;

    return {
      receipt: {
        contribution: toContribution(row, bills.get(row.bill_request_id) ?? null, reference),
        events,
        attempts,
      },
      error: null,
    };
  } catch (error) {
    return { receipt: null, error: messageOf(error) };
  }
}

/** Dignified, plain-language label for a contribution status. */
export function contributionStatusLabel(status: ContributionStatus): string {
  switch (status) {
    case "initiated":
      return "Started";
    case "awaiting_payment":
      return "Awaiting payment";
    case "paid_verified":
      return "Paid — confirmed by Paystack";
    case "settlement_pending":
      return "Paid — settling the bill";
    case "settled":
      return "Bill settled";
    case "failed":
      return "Payment not completed";
    case "refund_pending":
      return "Refund in progress";
    case "refunded":
      return "Refunded";
    case "under_investigation":
      return "Under review";
    default:
      return "Contribution";
  }
}

/** One-line explanation of what a status means for the donor. */
export function contributionStatusNote(status: ContributionStatus): string | null {
  switch (status) {
    case "awaiting_payment":
      return "Paystack has not confirmed this payment yet. You can finish or retry it from the contribution screen.";
    case "paid_verified":
      return "Your money is confirmed with Paystack. It has not been paid out to the bill issuer yet.";
    case "settlement_pending":
      return "Your contribution is confirmed. Helpr is paying the verified bill issuer.";
    case "settled":
      return "The bill issuer has been paid and the settlement was recorded.";
    case "failed":
      return "No money left your account for this attempt. You can try again with the same contribution.";
    case "refund_pending":
      return "A refund has been approved and is being processed through Paystack.";
    case "refunded":
      return "Paystack returned this contribution to your account.";
    case "under_investigation":
      return "An administrator is reviewing this contribution. Nothing is changed while it is under review.";
    default:
      return null;
  }
}

export function contributionStatusTone(status: ContributionStatus): StatusTone {
  switch (status) {
    case "paid_verified":
    case "settlement_pending":
    case "settled":
      return "positive";
    case "initiated":
    case "awaiting_payment":
    case "refund_pending":
      return "pending";
    case "failed":
      return "negative";
    case "under_investigation":
      return "negative";
    default:
      return "neutral";
  }
}

const MONTHS = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

/** 12 Mar 2026, 4:05 pm — readable on small screens without heavy libraries. */
export function formatActivityDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  const day = date.getDate();
  const month = MONTHS[date.getMonth()] ?? "";
  const year = date.getFullYear();
  const hours24 = date.getHours();
  const minutes = date.getMinutes().toString().padStart(2, "0");
  const suffix = hours24 >= 12 ? "pm" : "am";
  const hours12 = hours24 % 12 === 0 ? 12 : hours24 % 12;
  return `${day} ${month} ${year}, ${hours12}:${minutes} ${suffix}`;
}

/** Total the donor was actually asked to pay, falling back safely. */
export function chargedKobo(contribution: ActivityContribution): number {
  return contribution.totalChargedKobo > 0
    ? contribution.totalChargedKobo
    : contribution.amountKobo + contribution.feeKobo;
}

/** Short summary of the amount for list rows, e.g. "₦5,000.00". */
export function contributionAmountSummary(contribution: ActivityContribution): string {
  return formatNaira(contribution.amountKobo);
}
