/**
 * Helpr: settlement to verified bill issuers.
 *
 * A fully funded bill is NOT a settled bill. Money only leaves the platform to
 * a verified bill issuer after an administrator approves the settlement, and a
 * bill is only counted as settled once `paid_out` is recorded with evidence.
 *
 * Every amount here is an exact integer number of kobo, NGN only. The phone app
 * is never the authority for a transition: the database guard triggers and the
 * administrator-only RPC decide what may change.
 */

import { requireBackend } from "@/lib/backend";
import { isAdminRole, loadMyRole } from "@/lib/profile";

export type SettlementStatus =
  | "pending"
  | "approved"
  | "processing"
  | "paid_out"
  | "failed"
  | "cancelled";

export type SettlementEvidenceKind = "receipt" | "issuer_confirmation" | "transfer_proof" | "other";

export interface Settlement {
  id: string;
  billRequestId: string;
  requesterId: string | null;
  issuerId: string;
  issuerName: string;
  issuerCategory: string;
  amountKobo: number;
  status: SettlementStatus;
  transferReference: string | null;
  transferCode: string | null;
  failureReason: string | null;
  approvedAt: string | null;
  paidOutAt: string | null;
  createdAt: string;
}

export interface SettlementEvent {
  id: string;
  fromStatus: SettlementStatus | null;
  toStatus: SettlementStatus;
  actorRole: string;
  reason: string | null;
  createdAt: string;
}

export interface SettlementEvidenceItem {
  id: string;
  settlementId: string;
  kind: SettlementEvidenceKind;
  storagePath: string;
  note: string | null;
  createdAt: string;
}

export interface VerifiedIssuer {
  id: string;
  name: string;
  category: string;
}

export interface FundedBillAwaitingSettlement {
  id: string;
  category: string;
  amountKobo: number;
  displayName: string | null;
  status: string;
  fundedAt: string | null;
}

/**
 * True only when the signed-in account's stored profile role is administrator.
 * Settlement management screens use this to turn non-admins away, so promoting
 * or demoting an account changes access on the next load.
 */
export async function currentAccountIsAdmin(): Promise<boolean> {
  try {
    const { role, error } = await loadMyRole();
    if (error) return false;
    return isAdminRole(role);
  } catch {
    return false;
  }
}

const ADMIN_ONLY_ERROR = "Only an administrator can manage settlements.";

const STATUSES: SettlementStatus[] = [
  "pending",
  "approved",
  "processing",
  "paid_out",
  "failed",
  "cancelled",
];

const EVIDENCE_KINDS: SettlementEvidenceKind[] = [
  "receipt",
  "issuer_confirmation",
  "transfer_proof",
  "other",
];

/** Private bucket (images and PDFs only, 10 MB cap) that already exists. */
const EVIDENCE_BUCKET = "bill-evidence";

const MIME_EXTENSION: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "application/pdf": "pdf",
};

const SETTLEMENT_COLUMNS =
  "id, bill_request_id, requester_id, issuer_id, amount_kobo, status, transfer_reference, transfer_code, failure_reason, approved_at, paid_out_at, created_at";

const SETTLEMENT_SELECT = `${SETTLEMENT_COLUMNS}, bill_issuers(name, category)`;

const EVIDENCE_COLUMNS = "id, settlement_id, kind, storage_path, note, created_at";

const EVENT_COLUMNS = "id, from_status, to_status, actor_role, reason, created_at";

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

function toStatus(value: unknown): SettlementStatus {
  return STATUSES.includes(value as SettlementStatus) ? (value as SettlementStatus) : "pending";
}

function cleanText(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

async function currentUserId(): Promise<string | null> {
  const { data, error } = await requireBackend().auth.getUser();
  if (error) return null;
  return data.user?.id ?? null;
}

interface EmbeddedIssuer {
  name: string | null;
  category: string | null;
}

interface SettlementRow {
  id: string;
  bill_request_id: string;
  requester_id: string | null;
  issuer_id: string;
  amount_kobo: number | string;
  status: string;
  transfer_reference: string | null;
  transfer_code: string | null;
  failure_reason: string | null;
  approved_at: string | null;
  paid_out_at: string | null;
  created_at: string;
  bill_issuers: EmbeddedIssuer | EmbeddedIssuer[] | null;
}

function firstIssuer(value: SettlementRow["bill_issuers"]): EmbeddedIssuer | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return value ?? null;
}

function toSettlement(row: SettlementRow): Settlement {
  const issuer = firstIssuer(row.bill_issuers);
  return {
    id: row.id,
    billRequestId: row.bill_request_id,
    requesterId: row.requester_id,
    issuerId: row.issuer_id,
    issuerName: issuer?.name ?? "Verified issuer",
    issuerCategory: issuer?.category ?? "other",
    amountKobo: toInt(row.amount_kobo),
    status: toStatus(row.status),
    transferReference: row.transfer_reference,
    transferCode: row.transfer_code,
    failureReason: row.failure_reason,
    approvedAt: row.approved_at,
    paidOutAt: row.paid_out_at,
    createdAt: row.created_at,
  };
}

/** Human-readable label for a settlement status. */
export function settlementStatusLabel(status: SettlementStatus): string {
  switch (status) {
    case "pending":
      return "Waiting for review";
    case "approved":
      return "Approved — transfer not sent";
    case "processing":
      return "Transfer sent — awaiting confirmation";
    case "paid_out":
      return "Bill settled with issuer";
    case "failed":
      return "Transfer failed";
    default:
      return "Cancelled";
  }
}

/** One line a donor or requester can understand about the current stage. */
export function settlementStatusHint(status: SettlementStatus): string {
  switch (status) {
    case "pending":
      return "The bill is fully funded and waiting for an administrator to review the payout.";
    case "approved":
      return "An administrator approved the payout. The money has not left Helpr yet.";
    case "processing":
      return "The transfer was handed to Paystack. The bill is not settled until the issuer confirms.";
    case "paid_out":
      return "Helpr paid the verified bill issuer and recorded the evidence.";
    case "failed":
      return "The transfer did not go through. It can be retried or refunded.";
    default:
      return "This settlement was cancelled. Contributions may be eligible for a refund.";
  }
}

/** Every settlement, newest first, optionally narrowed to one status. */
export async function listSettlements(
  status?: SettlementStatus,
): Promise<{ settlements: Settlement[]; error: string | null }> {
  try {
    if (!(await currentAccountIsAdmin())) {
      return { settlements: [], error: ADMIN_ONLY_ERROR };
    }
    const db = requireBackend();
    const base = db.from("settlements").select(SETTLEMENT_SELECT);
    const scoped = status ? base.eq("status", status) : base;
    const { data, error } = await scoped.order("created_at", { ascending: false }).limit(100);

    if (error) return { settlements: [], error: messageOf(error) };
    const rows = (data ?? []) as unknown as SettlementRow[];
    return { settlements: rows.map(toSettlement), error: null };
  } catch (error) {
    return { settlements: [], error: messageOf(error) };
  }
}

/** The append-only history of one settlement. */
export async function loadSettlementEvents(
  settlementId: string,
): Promise<{ events: SettlementEvent[]; error: string | null }> {
  try {
    const { data, error } = await requireBackend()
      .from("settlement_events")
      .select(EVENT_COLUMNS)
      .eq("settlement_id", settlementId)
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
        fromStatus: row.from_status ? toStatus(row.from_status) : null,
        toStatus: toStatus(row.to_status),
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

/** Evidence recorded against one settlement. */
export async function loadSettlementEvidence(
  settlementId: string,
): Promise<{ items: SettlementEvidenceItem[]; error: string | null }> {
  try {
    const { data, error } = await requireBackend()
      .from("settlement_evidence")
      .select(EVIDENCE_COLUMNS)
      .eq("settlement_id", settlementId)
      .order("created_at", { ascending: true });

    if (error) return { items: [], error: messageOf(error) };
    const rows = (data ?? []) as unknown as {
      id: string;
      settlement_id: string;
      kind: string;
      storage_path: string;
      note: string | null;
      created_at: string;
    }[];

    return {
      items: rows.map((row) => ({
        id: row.id,
        settlementId: row.settlement_id,
        kind: EVIDENCE_KINDS.includes(row.kind as SettlementEvidenceKind)
          ? (row.kind as SettlementEvidenceKind)
          : "other",
        storagePath: row.storage_path,
        note: row.note,
        createdAt: row.created_at,
      })),
      error: null,
    };
  } catch (error) {
    return { items: [], error: messageOf(error) };
  }
}

/**
 * Uploads one piece of settlement evidence into private storage inside the
 * signed-in administrator's own folder, then records the pointer. Nothing is
 * given a public URL.
 */
export async function uploadSettlementEvidence(input: {
  settlementId: string;
  kind: SettlementEvidenceKind;
  localUri: string;
  mimeType: string;
  sizeBytes?: number | null;
  note?: string | null;
}): Promise<{ item: SettlementEvidenceItem | null; error: string | null }> {
  try {
    const userId = await currentUserId();
    if (!userId) return { item: null, error: "Sign in to attach settlement evidence." };

    const mime = input.mimeType.trim().toLowerCase();
    const extension = MIME_EXTENSION[mime];
    if (!extension) {
      return { item: null, error: "Attach a JPEG, PNG, WebP image or a PDF." };
    }
    if (input.sizeBytes && input.sizeBytes > 10485760) {
      return { item: null, error: "Each file must be 10 MB or smaller." };
    }

    const response = await fetch(input.localUri);
    const body = await response.arrayBuffer();

    const path = `${userId}/${input.settlementId}-${Date.now().toString(36)}.${extension}`;
    const supabase = requireBackend();

    const upload = await supabase.storage
      .from(EVIDENCE_BUCKET)
      .upload(path, body, { contentType: mime, upsert: false });

    if (upload.error) return { item: null, error: messageOf(upload.error) };

    const recorded = await supabase
      .from("settlement_evidence")
      .insert({
        settlement_id: input.settlementId,
        storage_path: path,
        kind: input.kind,
        note: cleanText(input.note),
        uploaded_by: userId,
      })
      .select(EVIDENCE_COLUMNS)
      .single();

    if (recorded.error) return { item: null, error: messageOf(recorded.error) };

    const row = recorded.data as unknown as {
      id: string;
      settlement_id: string;
      kind: string;
      storage_path: string;
      note: string | null;
      created_at: string;
    };

    return {
      item: {
        id: row.id,
        settlementId: row.settlement_id,
        kind: EVIDENCE_KINDS.includes(row.kind as SettlementEvidenceKind)
          ? (row.kind as SettlementEvidenceKind)
          : "other",
        storagePath: row.storage_path,
        note: row.note,
        createdAt: row.created_at,
      },
      error: null,
    };
  } catch (error) {
    return { item: null, error: messageOf(error) };
  }
}

/** Verified, active issuers an administrator may settle a bill with. */
export async function listVerifiedIssuers(): Promise<{
  issuers: VerifiedIssuer[];
  error: string | null;
}> {
  try {
    if (!(await currentAccountIsAdmin())) {
      return { issuers: [], error: ADMIN_ONLY_ERROR };
    }
    const { data, error } = await requireBackend().rpc("list_bill_issuers");
    if (error) return { issuers: [], error: messageOf(error) };
    const rows = (data ?? []) as unknown as { id: string; name: string; category: string }[];
    return {
      issuers: rows.map((row) => ({ id: row.id, name: row.name, category: row.category })),
      error: null,
    };
  } catch (error) {
    return { issuers: [], error: messageOf(error) };
  }
}

/** Fully funded bills that do not have a settlement record yet. */
export async function listFundedBillsAwaitingSettlement(): Promise<{
  bills: FundedBillAwaitingSettlement[];
  error: string | null;
}> {
  try {
    if (!(await currentAccountIsAdmin())) {
      return { bills: [], error: ADMIN_ONLY_ERROR };
    }
    const db = requireBackend();
    const billsResult = await db
      .from("bill_requests")
      .select("id, category, amount_kobo, display_name, status, funded_at")
      .in("status", ["fully_funded", "payment_processing"])
      .order("funded_at", { ascending: true })
      .limit(100);

    if (billsResult.error) return { bills: [], error: messageOf(billsResult.error) };

    const settlementResult = await db
      .from("settlements")
      .select("bill_request_id")
      .limit(500);
    if (settlementResult.error) return { bills: [], error: messageOf(settlementResult.error) };

    const taken = new Set(
      ((settlementResult.data ?? []) as unknown as { bill_request_id: string }[]).map(
        (row) => row.bill_request_id,
      ),
    );

    const rows = (billsResult.data ?? []) as unknown as {
      id: string;
      category: string;
      amount_kobo: number | string;
      display_name: string | null;
      status: string;
      funded_at: string | null;
    }[];

    return {
      bills: rows
        .filter((row) => !taken.has(row.id))
        .map((row) => ({
          id: row.id,
          category: row.category,
          amountKobo: toInt(row.amount_kobo),
          displayName: row.display_name,
          status: row.status,
          fundedAt: row.funded_at,
        })),
      error: null,
    };
  } catch (error) {
    return { bills: [], error: messageOf(error) };
  }
}

/**
 * Opens the pending settlement for a fully funded bill. The amount is always
 * read from the bill request itself, never typed in by the administrator.
 */
export async function createSettlement(input: {
  billRequestId: string;
  issuerId: string;
}): Promise<{ settlement: Settlement | null; error: string | null }> {
  try {
    if (!(await currentAccountIsAdmin())) {
      return { settlement: null, error: ADMIN_ONLY_ERROR };
    }
    const db = requireBackend();

    const billResult = await db
      .from("bill_requests")
      .select("id, requester_id, amount_kobo, status")
      .eq("id", input.billRequestId)
      .maybeSingle();

    if (billResult.error) return { settlement: null, error: messageOf(billResult.error) };
    if (!billResult.data) return { settlement: null, error: "That bill request was not found." };

    const bill = billResult.data as unknown as {
      id: string;
      requester_id: string;
      amount_kobo: number | string;
      status: string;
    };

    if (bill.status !== "fully_funded" && bill.status !== "payment_processing") {
      return { settlement: null, error: "Only a fully funded bill can be settled." };
    }

    const existing = await db
      .from("settlements")
      .select("id")
      .eq("bill_request_id", input.billRequestId)
      .maybeSingle();

    if (existing.error) return { settlement: null, error: messageOf(existing.error) };
    if (existing.data) {
      return { settlement: null, error: "This bill request already has a settlement." };
    }

    const inserted = await db
      .from("settlements")
      .insert({
        bill_request_id: bill.id,
        requester_id: bill.requester_id,
        issuer_id: input.issuerId,
        amount_kobo: toInt(bill.amount_kobo),
      })
      .select(SETTLEMENT_SELECT)
      .single();

    if (inserted.error) return { settlement: null, error: messageOf(inserted.error) };
    return { settlement: toSettlement(inserted.data as unknown as SettlementRow), error: null };
  } catch (error) {
    return { settlement: null, error: messageOf(error) };
  }
}

/** Administrator approval through the guarded database function. */
export async function approveSettlement(
  settlementId: string,
  note?: string | null,
): Promise<{ error: string | null }> {
  try {
    if (!(await currentAccountIsAdmin())) {
      return { error: ADMIN_ONLY_ERROR };
    }
    const { error } = await requireBackend().rpc("approve_settlement", {
      target: settlementId,
      note: cleanText(note),
    });
    return { error: error ? messageOf(error) : null };
  } catch (error) {
    return { error: messageOf(error) };
  }
}

async function patchSettlement(
  settlementId: string,
  changes: Record<string, string | null>,
): Promise<{ settlement: Settlement | null; error: string | null }> {
  try {
    if (!(await currentAccountIsAdmin())) {
      return { settlement: null, error: ADMIN_ONLY_ERROR };
    }
    const updated = await requireBackend()
      .from("settlements")
      .update(changes)
      .eq("id", settlementId)
      .select(SETTLEMENT_SELECT)
      .single();

    if (updated.error) return { settlement: null, error: messageOf(updated.error) };
    return { settlement: toSettlement(updated.data as unknown as SettlementRow), error: null };
  } catch (error) {
    return { settlement: null, error: messageOf(error) };
  }
}

/** Records that the payout was handed to Paystack. Does not mark it settled. */
export async function markSettlementProcessing(input: {
  settlementId: string;
  transferReference?: string | null;
  transferCode?: string | null;
}): Promise<{ settlement: Settlement | null; error: string | null }> {
  const reference = cleanText(input.transferReference);
  const code = cleanText(input.transferCode);
  if (!reference && !code) {
    return { settlement: null, error: "Enter the Paystack transfer reference or transfer code." };
  }
  return patchSettlement(input.settlementId, {
    status: "processing",
    transfer_reference: reference,
    transfer_code: code,
  });
}

/** Marks the bill as actually settled with the issuer. Evidence is required. */
export async function markSettlementPaidOut(
  settlementId: string,
): Promise<{ settlement: Settlement | null; error: string | null }> {
  try {
    const evidence = await loadSettlementEvidence(settlementId);
    if (evidence.error) return { settlement: null, error: evidence.error };
    if (evidence.items.length === 0) {
      return {
        settlement: null,
        error: "Attach the issuer receipt or transfer proof before marking a bill settled.",
      };
    }
    return patchSettlement(settlementId, { status: "paid_out" });
  } catch (error) {
    return { settlement: null, error: messageOf(error) };
  }
}

/** Marks the transfer as failed with a recorded reason. */
export async function markSettlementFailed(
  settlementId: string,
  reason: string,
): Promise<{ settlement: Settlement | null; error: string | null }> {
  const clean = cleanText(reason);
  if (!clean) return { settlement: null, error: "Give a reason so the history explains what happened." };
  return patchSettlement(settlementId, { status: "failed", failure_reason: clean });
}

/** Cancels a settlement that is no longer eligible for payout. */
export async function cancelSettlement(
  settlementId: string,
  reason: string,
): Promise<{ settlement: Settlement | null; error: string | null }> {
  const clean = cleanText(reason);
  if (!clean) return { settlement: null, error: "Give a reason for cancelling this settlement." };
  return patchSettlement(settlementId, { status: "cancelled", failure_reason: clean });
}
