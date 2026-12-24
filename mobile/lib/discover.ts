/**
 * Helpr: the Discover feed, bill details and Saved data layer.
 *
 * Everything here reads the shared backend. The phone is never the authority
 * for a bill's approval, funding totals, verification badge or status — those
 * come from the row the server returns. Public feed rows only carry the
 * dignified, approved display fields; identity documents, addresses, phone
 * numbers and account numbers are never requested here.
 */

import { requireBackend } from "@/lib/backend";
import {
  isPermissionFailure,
  readErrorText,
  reportFailure,
  reportNetworkReachable,
} from "@/lib/network";

export type BillCategory =
  | "electricity"
  | "healthcare"
  | "education"
  | "water"
  | "rent"
  | "other";

export interface DiscoverRequest {
  id: string;
  /** Approved display name, or the requester's first name only. */
  requesterName: string | null;
  /** Only ever an image the requester supplied with consent. */
  avatarUrl: string | null;
  category: BillCategory;
  /** Short, dignified explanation of the need. */
  summary: string | null;
  /** Bill issuer / service provider, e.g. a DisCo or a hospital. */
  providerName: string | null;
  /** Exact integer kobo. */
  targetKobo: number;
  fundedKobo: number;
  remainingKobo: number;
  currency: string;
  /** Server-decided verification state of the request. */
  verificationStatus: string;
  status: string;
  state: string | null;
  dueDate: string | null;
  submittedAt: string | null;
  savedByMe: boolean;
}

export interface BillDetail extends DiscoverRequest {
  /** The full explanation the requester wrote. */
  story: string | null;
  /** Masked reference, when the server exposes one for public view. */
  billReference: string | null;
  contributorsCount: number | null;
  settledAt: string | null;
  /** True when this request belongs to the signed-in account. */
  isMine: boolean;
}

export const CATEGORY_LABELS: Record<BillCategory, string> = {
  electricity: "Electricity",
  healthcare: "Healthcare",
  education: "Education",
  water: "Water",
  rent: "Rent-related",
  other: "Essential bill",
};

export const CATEGORY_ICONS: Record<BillCategory, string> = {
  electricity: "flash-outline",
  healthcare: "medkit-outline",
  education: "school-outline",
  water: "water-outline",
  rent: "home-outline",
  other: "receipt-outline",
};

/** Categories a request may be submitted under, in display order. */
export const BILL_CATEGORIES: BillCategory[] = [
  "electricity",
  "healthcare",
  "education",
  "water",
  "rent",
  "other",
];

/** Statuses the feed may show: reviewed requests that can still take help. */
const FEED_STATUSES = ["approved", "funding_in_progress"];

/** The saved-requests table. */
const SAVED_TABLE = "saved_bill_requests";

function rawMessage(error: unknown): string {
  if (error && typeof error === "object" && "message" in error) {
    const text = String((error as { message?: unknown }).message ?? "");
    if (text.trim()) return text.trim();
  }
  if (typeof error === "string" && error.trim()) return error.trim();
  return "";
}

function messageOf(error: unknown): string {
  // A refused read is not something the reader can act on, so the raw database
  // wording never reaches the interface; a network loss gets an offline hint.
  if (isPermissionFailure(error)) return readErrorText(error);
  const text = rawMessage(error);
  return text || readErrorText(error);
}

type Row = Record<string, unknown>;

function str(row: Row, ...keys: string[]): string | null {
  for (const key of keys) {
    const value = row[key];
    if (typeof value === "string" && value.trim().length > 0) return value.trim();
  }
  return null;
}

function int(row: Row, ...keys: string[]): number {
  for (const key of keys) {
    const value = row[key];
    const asNumber = typeof value === "number" ? value : Number(value);
    if (Number.isFinite(asNumber)) return Math.trunc(asNumber);
  }
  return 0;
}

function asCategory(value: string | null): BillCategory {
  return value && (BILL_CATEGORIES as string[]).includes(value)
    ? (value as BillCategory)
    : "other";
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

/** Ids the signed-in account has bookmarked. Never throws. */
async function savedIdsFor(userId: string | null): Promise<Set<string>> {
  if (!userId) return new Set();
  try {
    const { data, error } = await requireBackend()
      .from(SAVED_TABLE)
      .select("bill_request_id")
      .eq("user_id", userId);
    if (error || !data) return new Set();
    const ids = (data as Row[])
      .map((row) => str(row, "bill_request_id"))
      .filter((id): id is string => id !== null);
    return new Set(ids);
  } catch {
    return new Set();
  }
}

function toRequest(row: Row, saved: Set<string>, viewerId: string | null): DiscoverRequest {
  const targetKobo = Math.max(0, int(row, "amount_kobo", "target_kobo", "amount_requested_kobo"));
  const fundedKobo = Math.max(0, int(row, "funded_kobo", "amount_funded_kobo", "raised_kobo"));
  const explicitRemaining = int(row, "remaining_kobo");
  const remainingKobo = Math.max(
    0,
    explicitRemaining > 0 ? explicitRemaining : Math.max(0, targetKobo - fundedKobo),
  );
  const id = str(row, "id") ?? "";
  const ownerId = str(row, "user_id", "requester_id", "owner_id");

  return {
    id,
    requesterName: str(row, "display_name", "requester_display_name", "first_name"),
    avatarUrl: str(row, "avatar_url", "requester_avatar_url", "profile_image_url"),
    category: asCategory(str(row, "category")),
    summary: str(row, "summary", "short_description", "need_summary", "explanation"),
    providerName: str(row, "provider_name", "bill_issuer", "issuer", "service_provider"),
    targetKobo,
    fundedKobo,
    remainingKobo,
    currency: str(row, "currency") ?? "NGN",
    verificationStatus: str(row, "verification_status", "review_status") ?? "pending",
    status: str(row, "status") ?? "approved",
    state: str(row, "state", "city", "location"),
    dueDate: str(row, "due_date", "deadline"),
    submittedAt: str(row, "submitted_at", "approved_at", "created_at"),
    savedByMe: id.length > 0 && saved.has(id) && ownerId !== viewerId,
  };
}

export interface DiscoverResult {
  requests: DiscoverRequest[];
  error: string | null;
  /**
   * The explicit outcome of the read. Screens must use this — never the length
   * of `requests` — to tell a genuinely empty feed from a failed one.
   */
  status: "ok" | "error";
}

/**
 * The eligible public feed: reviewed requests that have not been fully funded.
 * Newest first, so a donor always sees the freshest genuine needs.
 */
export async function loadDiscoverFeed(limit = 30): Promise<DiscoverResult> {
  try {
    const db = requireBackend();
    const viewerId = await currentUserId();

    const { data, error } = await db
      .from("bill_requests")
      .select("*")
      .in("status", FEED_STATUSES)
      .order("created_at", { ascending: false })
      .limit(limit);

    if (error) {
      reportFailure(error);
      return { requests: [], error: messageOf(error), status: "error" };
    }
    reportNetworkReachable();

    const saved = await savedIdsFor(viewerId);
    const rows = ((data ?? []) as Row[]).filter((row) => {
      const ownerId = str(row, "user_id", "requester_id", "owner_id");
      return !viewerId || ownerId !== viewerId;
    });

    const requests = rows
      .map((row) => toRequest(row, saved, viewerId))
      .filter((request) => request.id.length > 0 && request.remainingKobo > 0);

    return { requests, error: null, status: "ok" };
  } catch (error) {
    reportFailure(error);
    return { requests: [], error: messageOf(error), status: "error" };
  }
}

export interface BillResult {
  request: BillDetail | null;
  error: string | null;
  /** Explicit outcome: a failed read is never reported as a missing bill. */
  status: "ok" | "error";
}

/** One request's complete public details, plus whether I bookmarked it. */
export async function loadBillRequest(id: string): Promise<BillResult> {
  try {
    if (!/^[0-9a-fA-F-]{8,64}$/.test(id)) {
      return { request: null, error: "That bill request link is not valid.", status: "error" };
    }

    const db = requireBackend();
    const viewerId = await currentUserId();

    const { data, error } = await db
      .from("bill_requests")
      .select("*")
      .eq("id", id)
      .maybeSingle();

    if (error) {
      reportFailure(error);
      return { request: null, error: messageOf(error), status: "error" };
    }
    reportNetworkReachable();
    if (!data) {
      return { request: null, error: "This bill request is no longer available.", status: "error" };
    }

    const row = data as Row;
    const saved = await savedIdsFor(viewerId);
    const base = toRequest(row, saved, viewerId);
    const ownerId = str(row, "user_id", "requester_id", "owner_id");

    return {
      request: {
        ...base,
        story: str(row, "story", "description", "explanation", "need_description"),
        billReference: str(row, "masked_reference", "public_reference", "bill_reference_masked"),
        contributorsCount: (() => {
          const count = int(row, "contributors_count", "donors_count");
          return count > 0 ? count : null;
        })(),
        settledAt: str(row, "settled_at"),
        isMine: viewerId !== null && ownerId === viewerId,
      },
      error: null,
      status: "ok",
    };
  } catch (error) {
    reportFailure(error);
    return { request: null, error: messageOf(error), status: "error" };
  }
}

/** The signed-in account's bookmarked requests. */
export async function loadSavedRequests(): Promise<DiscoverResult> {
  try {
    const viewerId = await currentUserId();
    if (!viewerId) {
      return { requests: [], error: "Sign in to see the requests you saved.", status: "error" };
    }

    const db = requireBackend();
    const { data, error } = await db
      .from(SAVED_TABLE)
      .select("bill_request_id, created_at")
      .eq("user_id", viewerId)
      .order("created_at", { ascending: false });

    if (error) {
      reportFailure(error);
      return { requests: [], error: messageOf(error), status: "error" };
    }

    const ids = ((data ?? []) as Row[])
      .map((row) => str(row, "bill_request_id"))
      .filter((value): value is string => value !== null);

    if (ids.length === 0) return { requests: [], error: null, status: "ok" };

    const bills = await db.from("bill_requests").select("*").in("id", ids);
    if (bills.error) {
      reportFailure(bills.error);
      return { requests: [], error: messageOf(bills.error), status: "error" };
    }

    const saved = new Set(ids);
    const byId = new Map<string, DiscoverRequest>();
    ((bills.data ?? []) as Row[]).forEach((row) => {
      const request = toRequest(row, saved, viewerId);
      if (request.id.length > 0) byId.set(request.id, request);
    });

    // Keep the bookmark order: most recently saved first.
    const requests = ids
      .map((billId) => byId.get(billId))
      .filter((request): request is DiscoverRequest => request !== undefined);

    return { requests, error: null, status: "ok" };
  } catch (error) {
    return { requests: [], error: messageOf(error), status: "error" };
  }
}

/** Saves or unsaves a request for the signed-in account. */
export async function toggleSavedRequest(
  billRequestId: string,
  shouldSave: boolean,
): Promise<{ error: string | null }> {
  try {
    const viewerId = await currentUserId();
    if (!viewerId) return { error: "Sign in to save requests for later." };

    if (!/^[0-9a-fA-F-]{8,64}$/.test(billRequestId)) {
      return { error: "That bill request link is not valid." };
    }

    const db = requireBackend();
    if (shouldSave) {
      const { data, error } = await db
        .from(SAVED_TABLE)
        .upsert(
          { user_id: viewerId, bill_request_id: billRequestId },
          { onConflict: "user_id,bill_request_id" },
        )
        .select("bill_request_id");
      if (error) return { error: messageOf(error) };
      const saved = ((data ?? []) as Row[]).some(
        (row) => str(row, "bill_request_id") === billRequestId,
      );
      return { error: saved ? null : "We could not save that request. Please try again." };
    }

    const { error } = await db
      .from(SAVED_TABLE)
      .delete()
      .eq("user_id", viewerId)
      .eq("bill_request_id", billRequestId);
    return { error: error ? messageOf(error) : null };
  } catch (error) {
    return { error: messageOf(error) };
  }
}

/** A calm one-line description of what the request's status means to a donor. */
export function requestStatusLabel(status: string): string {
  switch (status) {
    case "fully_funded":
      return "Fully funded — settling the bill";
    case "payment_processing":
      return "Bill payment in progress";
    case "bill_settled":
      return "Bill settled";
    case "closed":
    case "cancelled":
      return "Closed";
    case "rejected":
      return "Not approved";
    default:
      return "Open for help";
  }
}

/** "Verified" only when the server has actually verified the request. */
export function verificationLabel(status: string): string {
  switch (status) {
    case "verified":
    case "approved":
      return "Verified by Helpr";
    case "under_review":
      return "Under review";
    default:
      return "Reviewed by Helpr";
  }
}
