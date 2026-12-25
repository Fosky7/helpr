import { requireBackend } from "@/lib/backend";
import { evidenceLink, statusLabel, type BillCategory, type BillRequestStatus } from "@/lib/moderation";
import { isAdminRole, loadMyRole } from "@/lib/profile";

/**
 * Helpr: the administrator review queue.
 *
 * Everything here asks the shared backend and shows what the server answered.
 * Approving may carry an optional reason, rejecting needs one, and marking a
 * bill as paid goes through `public.mark_bill_paid`, which writes the audit
 * trail. The phone never decides that a decision was recorded.
 */

export interface ReviewProof {
  id: string;
  kind: string;
  storagePath: string;
  mimeType: string | null;
  sizeBytes: number | null;
  note: string | null;
  createdAt: string;
}

export interface ReviewQueueItem {
  id: string;
  requesterId: string;
  requesterName: string;
  requesterEmail: string | null;
  category: BillCategory;
  categoryLabel: string;
  amountKobo: number;
  issuerName: string;
  explanation: string;
  dueDate: string | null;
  status: BillRequestStatus;
  statusLabel: string;
  submittedAt: string | null;
  proof: ReviewProof[];
}

export type ReviewDecision = "approved" | "rejected";

const REQUEST_COLUMNS =
  "id, requester_id, display_name, category, amount_kobo, issuer_name, due_date, explanation, status, submitted_at, created_at";

const DOCUMENT_COLUMNS = "id, kind, storage_path, mime_type, size_bytes, note, created_at";

const PROFILE_COLUMNS = "id, email, first_name, display_name";

/**
 * True only when the signed-in account's stored profile role is administrator.
 * The review queue screens use this to turn non-admins away.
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

/** Bills waiting for an administrator's decision. */
const PENDING_STATUSES: BillRequestStatus[] = [
  "submitted",
  "under_review",
  "additional_info_required",
];

const CATEGORY_LABELS: Record<BillCategory, string> = {
  electricity: "Electricity",
  healthcare: "Healthcare",
  education: "Education",
  water: "Water",
  rent: "Rent",
  other: "Essential bill",
};

interface RequestRow {
  id: string;
  requester_id: string;
  display_name: string | null;
  category: BillCategory;
  amount_kobo: number | string | null;
  issuer_name: string;
  due_date: string | null;
  explanation: string;
  status: BillRequestStatus;
  submitted_at: string | null;
  created_at: string;
}

interface ProfileRow {
  id: string;
  email: string | null;
  first_name: string | null;
  display_name: string | null;
}

interface DocumentRow {
  id: string;
  kind: string;
  storage_path: string;
  mime_type: string | null;
  size_bytes: number | null;
  note: string | null;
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

/**
 * The pending-review queue, newest submission first, each bill with the person
 * who submitted it and the proof files they attached.
 */
export async function loadReviewQueue(
  limit = 60,
): Promise<{ items: ReviewQueueItem[]; error: string | null }> {
  try {
    const db = requireBackend();

    const { data, error } = await db
      .from("bill_requests")
      .select(REQUEST_COLUMNS)
      .in("status", PENDING_STATUSES)
      .order("submitted_at", { ascending: false, nullsFirst: false })
      .limit(limit);

    if (error) return { items: [], error: messageOf(error) };

    const rows = (data ?? []) as unknown as RequestRow[];
    if (rows.length === 0) return { items: [], error: null };

    const ids = rows.map((row) => row.id);
    const requesterIds = Array.from(new Set(rows.map((row) => row.requester_id)));

    const profiles = new Map<string, ProfileRow>();
    const [profilesResult, docsResult] = await Promise.all([
      db.from("profiles").select(PROFILE_COLUMNS).in("id", requesterIds),
      db
        .from("bill_documents")
        .select(DOCUMENT_COLUMNS)
        .in("bill_request_id", ids)
        .order("created_at", { ascending: true }),
    ]);

    if (!profilesResult.error) {
      for (const row of (profilesResult.data ?? []) as unknown as ProfileRow[]) {
        profiles.set(row.id, row);
      }
    }

    const proofByBill = new Map<string, ReviewProof[]>();
    if (!docsResult.error) {
      const docs = (docsResult.data ?? []) as unknown as Array<DocumentRow & { bill_request_id: string }>;
      for (const doc of docs) {
        const list = proofByBill.get(doc.bill_request_id) ?? [];
        list.push({
          id: doc.id,
          kind: doc.kind,
          storagePath: doc.storage_path,
          mimeType: doc.mime_type,
          sizeBytes: doc.size_bytes,
          note: doc.note,
          createdAt: doc.created_at,
        });
        proofByBill.set(doc.bill_request_id, list);
      }
    }

    const items: ReviewQueueItem[] = rows.map((row) => {
      const profile = profiles.get(row.requester_id);
      const name =
        (profile?.display_name ?? "").trim() ||
        (profile?.first_name ?? "").trim() ||
        (row.display_name ?? "").trim() ||
        "A neighbour";
      return {
        id: row.id,
        requesterId: row.requester_id,
        requesterName: name,
        requesterEmail: profile?.email ?? null,
        category: row.category,
        categoryLabel: CATEGORY_LABELS[row.category] ?? CATEGORY_LABELS.other,
        amountKobo: Math.max(0, Math.trunc(Number(row.amount_kobo ?? 0))),
        issuerName: row.issuer_name,
        explanation: row.explanation,
        dueDate: row.due_date,
        status: row.status,
        statusLabel: statusLabel(row.status),
        submittedAt: row.submitted_at,
        proof: proofByBill.get(row.id) ?? [],
      };
    });

    return { items, error: null };
  } catch (error) {
    return { items: [], error: messageOf(error) };
  }
}

/**
 * Approve (optional reason) or reject (reason required) one bill. The decision
 * is recorded by the server function so the audit trail stays complete.
 */
export async function decideBill(
  id: string,
  decision: ReviewDecision,
  reason: string,
): Promise<{ error: string | null }> {
  try {
    const clean = reason.trim();
    if (decision === "rejected" && clean.length === 0) {
      return { error: "A rejection needs a reason." };
    }

    const { error } = await requireBackend().rpc("review_bill_request", {
      target: id,
      decision,
      note: clean.length > 0 ? clean : null,
    });

    return { error: error ? messageOf(error) : null };
  } catch (error) {
    return { error: messageOf(error) };
  }
}

/** Convenience wrappers so screens read clearly. */
export function approveBill(id: string, reason = ""): Promise<{ error: string | null }> {
  return decideBill(id, "approved", reason);
}

export function rejectBill(id: string, reason: string): Promise<{ error: string | null }> {
  return decideBill(id, "rejected", reason);
}

/**
 * Record that the verified issuer has been paid, moving the bill to settled.
 * Its amount then counts toward totals and the leaderboard.
 */
export async function markBillPaid(
  id: string,
  note = "",
): Promise<{ error: string | null }> {
  try {
    const clean = note.trim();
    const { error } = await requireBackend().rpc("mark_bill_paid", {
      target: id,
      note: clean.length > 0 ? clean : null,
    });
    return { error: error ? messageOf(error) : null };
  } catch (error) {
    return { error: messageOf(error) };
  }
}

/** A short-lived signed link to one proof file (admin or requester only). */
export async function reviewProofLink(
  storagePath: string,
): Promise<{ url: string | null; error: string | null }> {
  return evidenceLink(storagePath);
}

/** "12 Mar 2026" for a submitted timestamp, or null when unusable. */
export function reviewDateLabel(value: string | null | undefined): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const months = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
  ];
  return `${date.getDate()} ${months[date.getMonth()]} ${date.getFullYear()}`;
}
