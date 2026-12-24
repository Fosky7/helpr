/**
 * Helpr: refunds and disputes.
 *
 * A refund is a recorded decision, never an edit to a payment. This file only
 * reads and writes the refund and dispute records through the database rules:
 * a donor can open a refund against their own contribution, an administrator
 * decides it, and the state machine triggers in the database refuse anything
 * else. The money itself goes back through Paystack's refund process, which
 * only the server can start — nothing here can move money, and no original
 * payment record is ever changed or deleted.
 *
 * Every amount here is an exact integer number of kobo, NGN only.
 */

import { requireBackend } from "@/lib/backend";

export type RefundStatus =
  | "requested"
  | "under_review"
  | "approved"
  | "processing"
  | "completed"
  | "rejected"
  | "cancelled";

export type RefundReason =
  | "request_rejected"
  | "bill_cancelled"
  | "settlement_failed"
  | "duplicate_contribution"
  | "incorrect_amount"
  | "suspected_fraud"
  | "donor_request"
  | "other";

export type RefundDecision = "under_review" | "approved" | "rejected" | "cancelled";

export type DisputeStatus =
  | "open"
  | "under_review"
  | "awaiting_information"
  | "resolved"
  | "closed"
  | "withdrawn";

export type DisputeCategory =
  | "payment_not_reflected"
  | "bill_not_settled"
  | "wrong_amount"
  | "duplicate_charge"
  | "unauthorised_charge"
  | "suspect_fraud"
  | "other";

export type DisputePriority = "low" | "normal" | "high" | "urgent";

export type DisputeResolution =
  | "refund_full"
  | "refund_partial"
  | "no_action"
  | "bill_settled"
  | "fraud_confirmed"
  | "other";

/** Who is writing a message on a dispute. */
export type DisputeAuthorRole = "donor" | "requester" | "admin";

export interface RefundRequest {
  id: string;
  contributionId: string | null;
  billRequestId: string;
  settlementId: string | null;
  donorId: string | null;
  amountKobo: number;
  reason: RefundReason;
  reasonNote: string | null;
  status: RefundStatus;
  decisionNote: string | null;
  paystackRefundReference: string | null;
  paystackRefundId: string | null;
  failureReason: string | null;
  refundedAt: string | null;
  reviewedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RefundEvent {
  id: string;
  fromStatus: RefundStatus | null;
  toStatus: RefundStatus;
  actorRole: string;
  reason: string | null;
  createdAt: string;
}

export interface Dispute {
  id: string;
  billRequestId: string;
  contributionId: string | null;
  refundRequestId: string | null;
  raisedBy: string | null;
  raisedByRole: string;
  category: DisputeCategory;
  subject: string;
  description: string;
  status: DisputeStatus;
  priority: DisputePriority;
  resolution: DisputeResolution | null;
  resolutionNote: string | null;
  resolvedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DisputeEvent {
  id: string;
  fromStatus: DisputeStatus | null;
  toStatus: DisputeStatus;
  actorRole: string;
  reason: string | null;
  createdAt: string;
}

export interface DisputeMessage {
  id: string;
  disputeId: string;
  authorRole: string;
  body: string;
  internal: boolean;
  createdAt: string;
}

const REFUND_STATUSES: RefundStatus[] = [
  "requested",
  "under_review",
  "approved",
  "processing",
  "completed",
  "rejected",
  "cancelled",
];

const REFUND_REASONS: RefundReason[] = [
  "request_rejected",
  "bill_cancelled",
  "settlement_failed",
  "duplicate_contribution",
  "incorrect_amount",
  "suspected_fraud",
  "donor_request",
  "other",
];

const DISPUTE_STATUSES: DisputeStatus[] = [
  "open",
  "under_review",
  "awaiting_information",
  "resolved",
  "closed",
  "withdrawn",
];

const DISPUTE_CATEGORIES: DisputeCategory[] = [
  "payment_not_reflected",
  "bill_not_settled",
  "wrong_amount",
  "duplicate_charge",
  "unauthorised_charge",
  "suspect_fraud",
  "other",
];

const DISPUTE_PRIORITIES: DisputePriority[] = ["low", "normal", "high", "urgent"];

const DISPUTE_RESOLUTIONS: DisputeResolution[] = [
  "refund_full",
  "refund_partial",
  "no_action",
  "bill_settled",
  "fraud_confirmed",
  "other",
];

export const REFUND_STATUS_LABELS: Record<RefundStatus, string> = {
  requested: "Refund requested",
  under_review: "Under review",
  approved: "Approved — not yet sent to Paystack",
  processing: "Refund sent to Paystack — awaiting confirmation",
  completed: "Refunded by Paystack",
  rejected: "Refund declined",
  cancelled: "Refund cancelled",
};

export const REFUND_REASON_LABELS: Record<RefundReason, string> = {
  request_rejected: "The request was rejected after I gave",
  bill_cancelled: "The bill was cancelled or became ineligible",
  settlement_failed: "The payout to the issuer failed",
  duplicate_contribution: "I was charged twice",
  incorrect_amount: "The amount charged was not what I confirmed",
  suspected_fraud: "I believe the request is fraudulent",
  donor_request: "I would like this contribution reviewed for a refund",
  other: "Something else",
};

export const DISPUTE_STATUS_LABELS: Record<DisputeStatus, string> = {
  open: "Open",
  under_review: "Under review",
  awaiting_information: "Waiting for your information",
  resolved: "Resolved",
  closed: "Closed",
  withdrawn: "Withdrawn",
};

export const DISPUTE_CATEGORY_LABELS: Record<DisputeCategory, string> = {
  payment_not_reflected: "My payment is not reflected",
  bill_not_settled: "The bill was not settled",
  wrong_amount: "The amount is wrong",
  duplicate_charge: "I was charged twice",
  unauthorised_charge: "I did not authorise this payment",
  suspect_fraud: "I think this is fraud",
  other: "Something else",
};

export const DISPUTE_PRIORITY_LABELS: Record<DisputePriority, string> = {
  low: "Low",
  normal: "Normal",
  high: "High",
  urgent: "Urgent",
};

export const DISPUTE_RESOLUTION_LABELS: Record<DisputeResolution, string> = {
  refund_full: "Full refund",
  refund_partial: "Partial refund",
  no_action: "No action needed",
  bill_settled: "Bill was settled with the issuer",
  fraud_confirmed: "Fraud confirmed",
  other: "Other — see note",
};

/** Reasons a donor may pick when asking for their own contribution back. */
export const DONOR_REFUND_REASONS: RefundReason[] = [
  "donor_request",
  "duplicate_contribution",
  "incorrect_amount",
  "suspected_fraud",
  "bill_cancelled",
  "request_rejected",
  "settlement_failed",
  "other",
];

/** True while a refund request is still live (not declined or withdrawn). */
export function isOpenRefundStatus(status: RefundStatus): boolean {
  return status !== "rejected" && status !== "cancelled";
}

/** One plain-language line about where a refund has got to. */
export function refundStatusHint(status: RefundStatus): string {
  switch (status) {
    case "requested":
      return "Your request is waiting for our team to look at it.";
    case "under_review":
      return "Our team is reviewing this contribution and the bill it supports.";
    case "approved":
      return "A refund was approved. It has not been sent to Paystack yet.";
    case "processing":
      return "Paystack has the refund and is returning the money to your original payment method.";
    case "completed":
      return "Paystack confirmed the money went back to your original payment method.";
    case "rejected":
      return "This refund was declined. The reason is shown below and you can raise a dispute.";
    default:
      return "This refund request was cancelled and is no longer being processed.";
  }
}

const REFUND_COLUMNS =
  "id, contribution_id, bill_request_id, settlement_id, donor_id, amount_kobo, reason, reason_note, status, decision_note, paystack_refund_reference, paystack_refund_id, failure_reason, refunded_at, reviewed_at, created_at, updated_at";

const REFUND_EVENT_COLUMNS =
  "id, refund_request_id, from_status, to_status, actor_role, reason, created_at";

const DISPUTE_COLUMNS =
  "id, bill_request_id, contribution_id, refund_request_id, raised_by, raised_by_role, category, subject, description, status, priority, resolution, resolution_note, resolved_at, created_at, updated_at";

const DISPUTE_EVENT_COLUMNS =
  "id, dispute_id, from_status, to_status, actor_role, reason, created_at";

const DISPUTE_MESSAGE_COLUMNS = "id, dispute_id, author_role, body, internal, created_at";

function messageOf(error: unknown): string {
  if (error && typeof error === "object" && "message" in error) {
    const text = String((error as { message?: unknown }).message ?? "");
    if (text.trim()) return text;
  }
  if (typeof error === "string" && error.trim()) return error;
  return "Something went wrong. Check your connection and try again.";
}

function toInt(value: unknown): number {
  const asNumber = typeof value === "number" ? value : Number(value);
  return Number.isFinite(asNumber) ? Math.trunc(asNumber) : 0;
}

function cleanText(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function toRefundStatus(value: unknown): RefundStatus {
  return REFUND_STATUSES.includes(value as RefundStatus) ? (value as RefundStatus) : "requested";
}

function toRefundReason(value: unknown): RefundReason {
  return REFUND_REASONS.includes(value as RefundReason) ? (value as RefundReason) : "other";
}

function toDisputeStatus(value: unknown): DisputeStatus {
  return DISPUTE_STATUSES.includes(value as DisputeStatus) ? (value as DisputeStatus) : "open";
}

function toDisputeCategory(value: unknown): DisputeCategory {
  return DISPUTE_CATEGORIES.includes(value as DisputeCategory) ? (value as DisputeCategory) : "other";
}

function toDisputePriority(value: unknown): DisputePriority {
  return DISPUTE_PRIORITIES.includes(value as DisputePriority) ? (value as DisputePriority) : "normal";
}

function toDisputeResolution(value: unknown): DisputeResolution | null {
  if (value === null || value === undefined) return null;
  return DISPUTE_RESOLUTIONS.includes(value as DisputeResolution)
    ? (value as DisputeResolution)
    : "other";
}

async function currentUserId(): Promise<string | null> {
  const { data, error } = await requireBackend().auth.getUser();
  if (error) return null;
  return data.user?.id ?? null;
}

interface RefundRow {
  id: string;
  contribution_id: string | null;
  bill_request_id: string;
  settlement_id: string | null;
  donor_id: string | null;
  amount_kobo: number | string;
  reason: string;
  reason_note: string | null;
  status: string;
  decision_note: string | null;
  paystack_refund_reference: string | null;
  paystack_refund_id: string | null;
  failure_reason: string | null;
  refunded_at: string | null;
  reviewed_at: string | null;
  created_at: string;
  updated_at: string;
}

function toRefund(row: RefundRow): RefundRequest {
  return {
    id: row.id,
    contributionId: row.contribution_id,
    billRequestId: row.bill_request_id,
    settlementId: row.settlement_id,
    donorId: row.donor_id,
    amountKobo: toInt(row.amount_kobo),
    reason: toRefundReason(row.reason),
    reasonNote: row.reason_note,
    status: toRefundStatus(row.status),
    decisionNote: row.decision_note,
    paystackRefundReference: row.paystack_refund_reference,
    paystackRefundId: row.paystack_refund_id,
    failureReason: row.failure_reason,
    refundedAt: row.refunded_at,
    reviewedAt: row.reviewed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function firstRefund(data: unknown): RefundRow | null {
  if (Array.isArray(data)) return (data[0] as RefundRow | undefined) ?? null;
  return (data as RefundRow | null) ?? null;
}

function firstDispute(data: unknown): DisputeRow | null {
  if (Array.isArray(data)) return (data[0] as DisputeRow | undefined) ?? null;
  return (data as DisputeRow | null) ?? null;
}

/** Refund requests visible to the signed-in account (own, or all for admins). */
export async function listRefundRequests(filter?: {
  status?: RefundStatus;
  contributionId?: string;
}): Promise<{ refunds: RefundRequest[]; error: string | null }> {
  try {
    const db = requireBackend();
    let query = db.from("refund_requests").select(REFUND_COLUMNS);
    if (filter?.status) query = query.eq("status", filter.status);
    if (filter?.contributionId) query = query.eq("contribution_id", filter.contributionId);
    const { data, error } = await query.order("created_at", { ascending: false }).limit(100);

    if (error) return { refunds: [], error: messageOf(error) };
    const rows = (data ?? []) as unknown as RefundRow[];
    return { refunds: rows.map(toRefund), error: null };
  } catch (error) {
    return { refunds: [], error: messageOf(error) };
  }
}

/** The append-only history of one refund request. */
export async function loadRefundEvents(
  refundRequestId: string,
): Promise<{ events: RefundEvent[]; error: string | null }> {
  try {
    const { data, error } = await requireBackend()
      .from("refund_events")
      .select(REFUND_EVENT_COLUMNS)
      .eq("refund_request_id", refundRequestId)
      .order("created_at", { ascending: false })
      .limit(20);

    if (error) return { events: [], error: messageOf(error) };
    const rows = (data ?? []) as unknown as {
      id: string;
      from_status: string | null;
      to_status: string;
      actor_role: string;
      reason: string | null;
      created_at: string;
    }[];

    return {
      events: rows.map((row) => ({
        id: row.id,
        fromStatus: row.from_status ? toRefundStatus(row.from_status) : null,
        toStatus: toRefundStatus(row.to_status),
        actorRole: row.actor_role,
        reason: row.reason,
        createdAt: row.created_at,
      })),
      error: null,
    };
  } catch (error) {
    return { events: [], error: messageOf(error) };
  }
}

/**
 * Opens a refund request against the signed-in donor's own contribution. The
 * database refuses a second live request for the same contribution, so a double
 * tap cannot open two refunds for one payment.
 */
export async function requestContributionRefund(input: {
  billRequestId: string;
  contributionId: string;
  amountKobo: number;
  reason: RefundReason;
  note?: string | null;
}): Promise<{ refund: RefundRequest | null; error: string | null }> {
  try {
    const amount = Math.trunc(input.amountKobo);
    if (!Number.isFinite(amount) || amount <= 0) {
      return { refund: null, error: "There is no refundable amount left on this contribution." };
    }

    const { data, error } = await requireBackend().rpc("request_refund", {
      p_bill_request_id: input.billRequestId,
      p_contribution_id: input.contributionId,
      p_amount_kobo: amount,
      p_reason: input.reason,
      p_note: cleanText(input.note),
    });

    if (error) return { refund: null, error: messageOf(error) };
    const row = firstRefund(data);
    if (!row) return { refund: null, error: "We could not open that refund request. Please try again." };
    return { refund: toRefund(row), error: null };
  } catch (error) {
    return { refund: null, error: messageOf(error) };
  }
}

/** Administrator decision: move a refund to review, approval, rejection or cancel. */
export async function decideRefundRequest(input: {
  refundRequestId: string;
  decision: RefundDecision;
  note?: string | null;
}): Promise<{ error: string | null }> {
  try {
    const clean = cleanText(input.note);
    if (input.decision === "rejected" && !clean) {
      return { error: "Give a reason so the donor understands why the refund was declined." };
    }
    const { error } = await requireBackend().rpc("decide_refund_request", {
      target: input.refundRequestId,
      decision: input.decision,
      note: clean,
    });
    return { error: error ? messageOf(error) : null };
  } catch (error) {
    return { error: messageOf(error) };
  }
}

/**
 * Records that the refund was handed to Paystack. This does not mark the money
 * as returned: only Paystack confirming the refund completes it.
 */
export async function recordPaystackRefund(input: {
  refundRequestId: string;
  reference: string;
  refundId?: string | null;
}): Promise<{ refund: RefundRequest | null; error: string | null }> {
  try {
    const reference = cleanText(input.reference);
    if (!reference) {
      return { refund: null, error: "Enter the Paystack refund reference." };
    }

    const { data, error } = await requireBackend()
      .from("refund_requests")
      .update({
        status: "processing",
        paystack_refund_reference: reference,
        paystack_refund_id: cleanText(input.refundId),
        failure_reason: null,
      })
      .eq("id", input.refundRequestId)
      .select(REFUND_COLUMNS)
      .single();

    if (error) return { refund: null, error: messageOf(error) };
    return { refund: toRefund(data as unknown as RefundRow), error: null };
  } catch (error) {
    return { refund: null, error: messageOf(error) };
  }
}

/** Marks the refund completed, which requires the database's refunded timestamp. */
export async function markRefundCompleted(
  refundRequestId: string,
): Promise<{ refund: RefundRequest | null; error: string | null }> {
  try {
    const { data, error } = await requireBackend()
      .from("refund_requests")
      .update({ status: "completed" })
      .eq("id", refundRequestId)
      .select(REFUND_COLUMNS)
      .single();

    if (error) return { refund: null, error: messageOf(error) };
    return { refund: toRefund(data as unknown as RefundRow), error: null };
  } catch (error) {
    return { refund: null, error: messageOf(error) };
  }
}

interface DisputeRow {
  id: string;
  bill_request_id: string;
  contribution_id: string | null;
  refund_request_id: string | null;
  raised_by: string | null;
  raised_by_role: string;
  category: string;
  subject: string;
  description: string;
  status: string;
  priority: string;
  resolution: string | null;
  resolution_note: string | null;
  resolved_at: string | null;
  created_at: string;
  updated_at: string;
}

function toDispute(row: DisputeRow): Dispute {
  return {
    id: row.id,
    billRequestId: row.bill_request_id,
    contributionId: row.contribution_id,
    refundRequestId: row.refund_request_id,
    raisedBy: row.raised_by,
    raisedByRole: row.raised_by_role,
    category: toDisputeCategory(row.category),
    subject: row.subject,
    description: row.description,
    status: toDisputeStatus(row.status),
    priority: toDisputePriority(row.priority),
    resolution: toDisputeResolution(row.resolution),
    resolutionNote: row.resolution_note,
    resolvedAt: row.resolved_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** Disputes visible to the signed-in account (own, or all for admins). */
export async function listDisputes(filter?: {
  status?: DisputeStatus;
  contributionId?: string;
}): Promise<{ disputes: Dispute[]; error: string | null }> {
  try {
    const db = requireBackend();
    let query = db.from("disputes").select(DISPUTE_COLUMNS);
    if (filter?.status) query = query.eq("status", filter.status);
    if (filter?.contributionId) query = query.eq("contribution_id", filter.contributionId);
    const { data, error } = await query.order("created_at", { ascending: false }).limit(100);

    if (error) return { disputes: [], error: messageOf(error) };
    const rows = (data ?? []) as unknown as DisputeRow[];
    return { disputes: rows.map(toDispute), error: null };
  } catch (error) {
    return { disputes: [], error: messageOf(error) };
  }
}

/** The append-only history of one dispute. */
export async function loadDisputeEvents(
  disputeId: string,
): Promise<{ events: DisputeEvent[]; error: string | null }> {
  try {
    const { data, error } = await requireBackend()
      .from("dispute_events")
      .select(DISPUTE_EVENT_COLUMNS)
      .eq("dispute_id", disputeId)
      .order("created_at", { ascending: false })
      .limit(20);

    if (error) return { events: [], error: messageOf(error) };
    const rows = (data ?? []) as unknown as {
      id: string;
      from_status: string | null;
      to_status: string;
      actor_role: string;
      reason: string | null;
      created_at: string;
    }[];

    return {
      events: rows.map((row) => ({
        id: row.id,
        fromStatus: row.from_status ? toDisputeStatus(row.from_status) : null,
        toStatus: toDisputeStatus(row.to_status),
        actorRole: row.actor_role,
        reason: row.reason,
        createdAt: row.created_at,
      })),
      error: null,
    };
  } catch (error) {
    return { events: [], error: messageOf(error) };
  }
}

/** Messages on a dispute. Internal notes are filtered by the database rules. */
export async function loadDisputeMessages(
  disputeId: string,
): Promise<{ messages: DisputeMessage[]; error: string | null }> {
  try {
    const { data, error } = await requireBackend()
      .from("dispute_messages")
      .select(DISPUTE_MESSAGE_COLUMNS)
      .eq("dispute_id", disputeId)
      .order("created_at", { ascending: true })
      .limit(100);

    if (error) return { messages: [], error: messageOf(error) };
    const rows = (data ?? []) as unknown as {
      id: string;
      dispute_id: string;
      author_role: string;
      body: string;
      internal: boolean;
      created_at: string;
    }[];

    return {
      messages: rows.map((row) => ({
        id: row.id,
        disputeId: row.dispute_id,
        authorRole: row.author_role,
        body: row.body,
        internal: row.internal,
        createdAt: row.created_at,
      })),
      error: null,
    };
  } catch (error) {
    return { messages: [], error: messageOf(error) };
  }
}

/**
 * Opens a dispute from the signed-in account's own contribution. The original
 * payment history is untouched: a dispute only adds a new record.
 */
export async function raiseDispute(input: {
  billRequestId: string;
  contributionId?: string | null;
  refundRequestId?: string | null;
  category: DisputeCategory;
  subject: string;
  description: string;
  raisedByRole?: "donor" | "requester";
}): Promise<{ dispute: Dispute | null; error: string | null }> {
  try {
    const userId = await currentUserId();
    if (!userId) return { dispute: null, error: "Sign in to raise a dispute." };

    const subject = input.subject.trim();
    const description = input.description.trim();
    if (subject.length < 3) {
      return { dispute: null, error: "Give the dispute a short subject of at least 3 characters." };
    }
    if (description.length < 10) {
      return { dispute: null, error: "Describe what happened in at least 10 characters." };
    }

    const { data, error } = await requireBackend()
      .from("disputes")
      .insert({
        bill_request_id: input.billRequestId,
        contribution_id: cleanText(input.contributionId),
        refund_request_id: cleanText(input.refundRequestId),
        raised_by: userId,
        raised_by_role: input.raisedByRole ?? "donor",
        category: input.category,
        subject,
        description,
      })
      .select(DISPUTE_COLUMNS)
      .single();

    if (error) return { dispute: null, error: messageOf(error) };
    return { dispute: toDispute(data as unknown as DisputeRow), error: null };
  } catch (error) {
    return { dispute: null, error: messageOf(error) };
  }
}

/** Administrator: move a dispute to review, waiting for information, withdrawn or closed. */
export async function updateDisputeStatus(input: {
  disputeId: string;
  status: "under_review" | "awaiting_information" | "withdrawn" | "closed";
  note?: string | null;
}): Promise<{ dispute: Dispute | null; error: string | null }> {
  try {
    const { data, error } = await requireBackend()
      .from("disputes")
      .update({ status: input.status, resolution_note: cleanText(input.note) })
      .eq("id", input.disputeId)
      .select(DISPUTE_COLUMNS)
      .single();

    if (error) return { dispute: null, error: messageOf(error) };
    return { dispute: toDispute(data as unknown as DisputeRow), error: null };
  } catch (error) {
    return { dispute: null, error: messageOf(error) };
  }
}

/** Administrator resolution through the guarded database function. */
export async function resolveDispute(input: {
  disputeId: string;
  resolution: DisputeResolution;
  note?: string | null;
}): Promise<{ error: string | null }> {
  try {
    const { error } = await requireBackend().rpc("resolve_dispute", {
      target: input.disputeId,
      p_resolution: input.resolution,
      note: cleanText(input.note),
    });
    return { error: error ? messageOf(error) : null };
  } catch (error) {
    return { error: messageOf(error) };
  }
}

/** Adds a message to a dispute. Messages are never edited or deleted. */
export async function addDisputeMessage(input: {
  disputeId: string;
  body: string;
  authorRole: DisputeAuthorRole;
  internal?: boolean;
}): Promise<{ error: string | null }> {
  try {
    const userId = await currentUserId();
    if (!userId) return { error: "Sign in to add a message." };

    const body = input.body.trim();
    if (body.length === 0) return { error: "Write a message first." };
    if (body.length > 4000) return { error: "Keep the message under 4000 characters." };

    const { error } = await requireBackend()
      .from("dispute_messages")
      .insert({
        dispute_id: input.disputeId,
        author_id: userId,
        author_role: input.authorRole,
        body,
        internal: input.internal === true,
      });

    return { error: error ? messageOf(error) : null };
  } catch (error) {
    return { error: messageOf(error) };
  }
}
