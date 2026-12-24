import { requireBackend } from "@/lib/backend";

/**
 * Helpr: verification and moderation access for administrators.
 *
 * Every function here goes through the shared backend and the database's own
 * security rules. The phone app never decides that a request is approved, that
 * a decision was recorded or that an account is suspended — it asks the
 * server and shows what the server returned.
 */

export type BillRequestStatus =
  | "draft"
  | "submitted"
  | "under_review"
  | "additional_info_required"
  | "approved"
  | "rejected"
  | "funding_in_progress"
  | "fully_funded"
  | "payment_processing"
  | "bill_settled"
  | "closed"
  | "cancelled";

export type BillCategory =
  | "electricity"
  | "healthcare"
  | "education"
  | "water"
  | "rent"
  | "other";

/** Decisions an administrator may record from the review screen. */
export type ReviewDecision =
  | "under_review"
  | "additional_info_required"
  | "approved"
  | "rejected";

export interface ModerationQueueItem {
  id: string;
  requesterId: string;
  displayName: string | null;
  requesterName: string | null;
  requesterEmail: string | null;
  requesterSuspended: boolean;
  category: BillCategory;
  amountKobo: number;
  issuerName: string;
  explanation: string;
  dueDate: string | null;
  status: BillRequestStatus;
  submittedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface BillDocument {
  id: string;
  kind: string;
  storagePath: string;
  mimeType: string | null;
  sizeBytes: number | null;
  note: string | null;
  createdAt: string;
}

export interface BillRequestEvent {
  id: string;
  fromStatus: BillRequestStatus | null;
  toStatus: BillRequestStatus;
  actorRole: string;
  reason: string | null;
  createdAt: string;
}

export interface ModerationDetail {
  request: ModerationQueueItem & {
    billReference: string | null;
    recipientPhone: string | null;
    recipientEmail: string | null;
    recipientNote: string | null;
    consentAccepted: boolean;
    decisionNote: string | null;
    informationRequest: string | null;
    reviewedAt: string | null;
    fundedAt: string | null;
    settledAt: string | null;
    closedAt: string | null;
  };
  documents: BillDocument[];
  events: BillRequestEvent[];
  duplicates: DuplicateCandidate[];
}

export interface DuplicateCandidate {
  id: string;
  requesterId: string;
  status: BillRequestStatus;
  createdAt: string;
}

const REQUEST_COLUMNS =
  "id, requester_id, display_name, category, amount_kobo, issuer_name, bill_reference, due_date, explanation, recipient_phone, recipient_email, recipient_note, consent_accepted, status, submitted_at, reviewed_at, reviewed_by, decision_note, information_request, funded_at, settled_at, closed_at, created_at, updated_at";

const PROFILE_COLUMNS = "id, email, first_name, display_name, role, suspended_at";

const DOCUMENT_COLUMNS = "id, kind, storage_path, mime_type, size_bytes, note, created_at";

const EVENT_COLUMNS = "id, from_status, to_status, actor_role, reason, created_at";

const QUEUE_STATUSES: BillRequestStatus[] = [
  "submitted",
  "under_review",
  "additional_info_required",
];

interface RequestRow {
  id: string;
  requester_id: string;
  display_name: string | null;
  category: BillCategory;
  amount_kobo: number;
  issuer_name: string;
  bill_reference: string | null;
  due_date: string | null;
  explanation: string;
  recipient_phone: string | null;
  recipient_email: string | null;
  recipient_note: string | null;
  consent_accepted: boolean;
  status: BillRequestStatus;
  submitted_at: string | null;
  reviewed_at: string | null;
  reviewed_by: string | null;
  decision_note: string | null;
  information_request: string | null;
  funded_at: string | null;
  settled_at: string | null;
  closed_at: string | null;
  created_at: string;
  updated_at: string;
}

interface ProfileRow {
  id: string;
  email: string | null;
  first_name: string | null;
  display_name: string | null;
  role: string;
  suspended_at: string | null;
}

function messageOf(error: unknown): string {
  if (error && typeof error === "object" && "message" in error) {
    const text = String((error as { message?: unknown }).message ?? "");
    if (text.trim()) return text;
  }
  if (typeof error === "string" && error.trim()) return error;
  return "Something went wrong. Check your connection and try again.";
}

/** Only an administrator role may review requests; the database enforces it too. */
export function canModerate(role: string | null | undefined): boolean {
  return role === "admin";
}

export function statusLabel(status: BillRequestStatus): string {
  switch (status) {
    case "draft":
      return "Draft";
    case "submitted":
      return "Submitted";
    case "under_review":
      return "Under review";
    case "additional_info_required":
      return "More information needed";
    case "approved":
      return "Approved";
    case "rejected":
      return "Rejected";
    case "funding_in_progress":
      return "Funding in progress";
    case "fully_funded":
      return "Fully funded";
    case "payment_processing":
      return "Payment processing";
    case "bill_settled":
      return "Bill settled";
    case "closed":
      return "Closed";
    case "cancelled":
      return "Cancelled";
    default:
      return "Unknown";
  }
}

export function categoryLabel(category: BillCategory): string {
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

/** Human-readable label for a recorded review decision. */
export function decisionLabel(decision: ReviewDecision): string {
  switch (decision) {
    case "under_review":
      return "Mark under review";
    case "additional_info_required":
      return "Ask for more information";
    case "approved":
      return "Approve for discovery";
    case "rejected":
      return "Reject request";
    default:
      return "Record decision";
  }
}

async function profilesByIds(ids: string[]): Promise<Map<string, ProfileRow>> {
  const map = new Map<string, ProfileRow>();
  const unique = Array.from(new Set(ids));
  if (unique.length === 0) return map;

  const { data, error } = await requireBackend()
    .from("profiles")
    .select(PROFILE_COLUMNS)
    .in("id", unique);

  if (error) return map;
  for (const row of (data ?? []) as unknown as ProfileRow[]) {
    map.set(row.id, row);
  }
  return map;
}

function toQueueItem(row: RequestRow, profile: ProfileRow | undefined): ModerationQueueItem {
  const name =
    (profile?.display_name ?? "").trim() ||
    (profile?.first_name ?? "").trim() ||
    (row.display_name ?? "").trim() ||
    null;
  return {
    id: row.id,
    requesterId: row.requester_id,
    displayName: row.display_name,
    requesterName: name,
    requesterEmail: profile?.email ?? null,
    requesterSuspended: profile ? profile.suspended_at !== null : false,
    category: row.category,
    amountKobo: Number(row.amount_kobo ?? 0),
    issuerName: row.issuer_name,
    explanation: row.explanation,
    dueDate: row.due_date,
    status: row.status,
    submittedAt: row.submitted_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/**
 * Requests waiting for a decision. Pass a specific status to narrow the queue,
 * or nothing to see everything that is not yet approved or closed.
 */
export async function loadModerationQueue(
  status?: BillRequestStatus,
): Promise<{ items: ModerationQueueItem[]; error: string | null }> {
  try {
    const supabase = requireBackend();
    const statuses = status ? [status] : QUEUE_STATUSES;

    const { data, error } = await supabase
      .from("bill_requests")
      .select(REQUEST_COLUMNS)
      .in("status", statuses)
      .order("submitted_at", { ascending: true, nullsFirst: false })
      .limit(100);

    if (error) return { items: [], error: messageOf(error) };

    const rows = (data ?? []) as unknown as RequestRow[];
    const profiles = await profilesByIds(rows.map((row) => row.requester_id));
    const items = rows.map((row) => toQueueItem(row, profiles.get(row.requester_id)));
    return { items, error: null };
  } catch (error) {
    return { items: [], error: messageOf(error) };
  }
}

/** One request with its private details, evidence, history and possible copies. */
export async function loadModerationDetail(
  id: string,
): Promise<{ detail: ModerationDetail | null; error: string | null }> {
  try {
    const supabase = requireBackend();

    const { data, error } = await supabase
      .from("bill_requests")
      .select(REQUEST_COLUMNS)
      .eq("id", id)
      .maybeSingle();

    if (error) return { detail: null, error: messageOf(error) };
    if (!data) return { detail: null, error: "This request could not be found." };

    const row = data as unknown as RequestRow;
    const profiles = await profilesByIds([row.requester_id]);
    const base = toQueueItem(row, profiles.get(row.requester_id));

    const docsResult = await supabase
      .from("bill_documents")
      .select(DOCUMENT_COLUMNS)
      .eq("bill_request_id", id)
      .order("created_at", { ascending: true });

    if (docsResult.error) return { detail: null, error: messageOf(docsResult.error) };

    const eventsResult = await supabase
      .from("bill_request_events")
      .select(EVENT_COLUMNS)
      .eq("bill_request_id", id)
      .order("created_at", { ascending: false });

    if (eventsResult.error) return { detail: null, error: messageOf(eventsResult.error) };

    const documents: BillDocument[] = ((docsResult.data ?? []) as unknown as Array<{
      id: string;
      kind: string;
      storage_path: string;
      mime_type: string | null;
      size_bytes: number | null;
      note: string | null;
      created_at: string;
    }>).map((doc) => ({
      id: doc.id,
      kind: doc.kind,
      storagePath: doc.storage_path,
      mimeType: doc.mime_type,
      sizeBytes: doc.size_bytes,
      note: doc.note,
      createdAt: doc.created_at,
    }));

    const events: BillRequestEvent[] = ((eventsResult.data ?? []) as unknown as Array<{
      id: string;
      from_status: BillRequestStatus | null;
      to_status: BillRequestStatus;
      actor_role: string;
      reason: string | null;
      created_at: string;
    }>).map((event) => ({
      id: event.id,
      fromStatus: event.from_status,
      toStatus: event.to_status,
      actorRole: event.actor_role,
      reason: event.reason,
      createdAt: event.created_at,
    }));

    let duplicates: DuplicateCandidate[] = [];
    if (row.bill_reference && row.bill_reference.trim().length > 0) {
      const dup = await findDuplicateBills(row.bill_reference, row.issuer_name, Number(row.amount_kobo));
      duplicates = dup.candidates.filter((candidate) => candidate.id !== id);
    }

    return {
      detail: {
        request: {
          ...base,
          billReference: row.bill_reference,
          recipientPhone: row.recipient_phone,
          recipientEmail: row.recipient_email,
          recipientNote: row.recipient_note,
          consentAccepted: row.consent_accepted,
          decisionNote: row.decision_note,
          informationRequest: row.information_request,
          reviewedAt: row.reviewed_at,
          fundedAt: row.funded_at,
          settledAt: row.settled_at,
          closedAt: row.closed_at,
        },
        documents,
        events,
        duplicates,
      },
      error: null,
    };
  } catch (error) {
    return { detail: null, error: messageOf(error) };
  }
}

/** Other live requests that share the same issuer reference and amount. */
export async function findDuplicateBills(
  billReference: string,
  issuerName: string,
  amountKobo: number,
): Promise<{ candidates: DuplicateCandidate[]; error: string | null }> {
  try {
    const { data, error } = await requireBackend().rpc("find_possible_duplicate_bills", {
      p_bill_reference: billReference,
      p_issuer: issuerName,
      p_amount_kobo: amountKobo,
    });
    if (error) return { candidates: [], error: messageOf(error) };
    const rows = (data ?? []) as unknown as Array<{
      id: string;
      requester_id: string;
      status: BillRequestStatus;
      created_at: string;
    }>;
    return {
      candidates: rows.map((row) => ({
        id: row.id,
        requesterId: row.requester_id,
        status: row.status,
        createdAt: row.created_at,
      })),
      error: null,
    };
  } catch (error) {
    return { candidates: [], error: messageOf(error) };
  }
}

/**
 * Records an administrative decision through the server function, which writes
 * the audit trail. A rejection needs a recorded reason.
 */
export async function recordReviewDecision(
  id: string,
  decision: ReviewDecision,
  note: string,
): Promise<{ error: string | null }> {
  try {
    const clean = note.trim();
    if (decision === "rejected" && clean.length === 0) {
      return { error: "A rejection needs a recorded reason." };
    }
    if ((decision === "additional_info_required" || decision === "approved") && clean.length === 0) {
      return { error: "Write a short note so the decision is clear in the history." };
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

/**
 * A short-lived signed link to one piece of private evidence. Only an
 * administrator or the requester can obtain one, and it expires quickly.
 */
export async function evidenceLink(
  storagePath: string,
): Promise<{ url: string | null; error: string | null }> {
  try {
    const { data, error } = await requireBackend()
      .storage
      .from("bill-evidence")
      .createSignedUrl(storagePath, 300);

    if (error) return { url: null, error: messageOf(error) };
    return { url: data?.signedUrl ?? null, error: null };
  } catch (error) {
    return { url: null, error: messageOf(error) };
  }
}
