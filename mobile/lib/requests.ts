/**
 * Helpr: presentation helpers for Discover, bill details and Saved.
 *
 * Nothing here decides a request's approval, funding totals, verification
 * badge or status — those come from the row the server returned (see
 * lib/discover.ts). These helpers only shape an approved request into the
 * calm, dignified card a donor sees, and keep the skip / undo deck coherent.
 */

import { requireBackend } from "@/lib/backend";
import {
  CATEGORY_LABELS,
  requestStatusLabel,
  verificationLabel,
  type BillCategory,
  type DiscoverRequest,
} from "@/lib/discover";
import { formatNaira, fundingPercent } from "@/lib/money";
import {
  isPermissionFailure,
  reportFailure,
  reportNetworkReachable,
} from "@/lib/network";

/** Requests in these statuses may still receive help. */
const OPEN_STATUSES = ["approved", "funding_in_progress"];

const MONTHS = [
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

const DAY_MS = 86_400_000;

/** Everything a Discover or Saved card needs, already formatted for display. */
export interface RequestCardView {
  id: string;
  displayName: string;
  initials: string;
  avatarUrl: string | null;
  category: BillCategory;
  categoryLabel: string;
  summary: string;
  providerName: string | null;
  state: string | null;
  targetLabel: string;
  fundedLabel: string;
  remainingLabel: string;
  percent: number;
  verified: boolean;
  verificationLabel: string;
  statusLabel: string;
  submittedLabel: string | null;
  dueLabel: string | null;
  savedByMe: boolean;
  canHelp: boolean;
}

function parseDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** "12 Mar 2026" — never a raw server timestamp. */
export function formatCalendarDate(value: string | null | undefined): string | null {
  const date = parseDate(value);
  if (!date) return null;
  return `${date.getDate()} ${MONTHS[date.getMonth()]} ${date.getFullYear()}`;
}

/** A respectful, relative line about when the bill is due. */
export function dueDateLabel(dueDate: string | null | undefined): string | null {
  const date = parseDate(dueDate);
  if (!date) return null;
  const formatted = formatCalendarDate(dueDate) ?? "";
  const days = Math.ceil((date.getTime() - Date.now()) / DAY_MS);
  if (days < 0) return `Was due ${formatted}`;
  if (days === 0) return "Due today";
  if (days === 1) return "Due tomorrow";
  if (days <= 14) return `Due in ${days} days`;
  return `Due ${formatted}`;
}

/** "Submitted 3 Feb 2026", or null when there is no usable date. */
export function submittedLabel(submittedAt: string | null | undefined): string | null {
  const formatted = formatCalendarDate(submittedAt);
  return formatted ? `Submitted ${formatted}` : null;
}

/** Up to two initials for the placeholder avatar. */
export function initialsFor(name: string): string {
  const words = name
    .trim()
    .split(/\s+/)
    .filter((word) => word.length > 0);
  if (words.length === 0) return "H";
  const letters = words
    .slice(0, 2)
    .map((word) => word.charAt(0).toUpperCase())
    .join("");
  return letters.length > 0 ? letters : "H";
}

/** True while the request can still take contributions. */
export function isOpenForHelp(request: DiscoverRequest): boolean {
  return (
    request.remainingKobo > 0 &&
    request.fundedKobo < request.targetKobo &&
    OPEN_STATUSES.includes(request.status)
  );
}

/** Shapes one server row into the card's display model. */
export function cardViewFor(request: DiscoverRequest): RequestCardView {
  const displayName = request.requesterName?.trim() || "A neighbour";
  const categoryLabel = CATEGORY_LABELS[request.category] ?? CATEGORY_LABELS.other;

  return {
    id: request.id,
    displayName,
    initials: initialsFor(displayName),
    avatarUrl: request.avatarUrl,
    category: request.category,
    categoryLabel,
    summary:
      request.summary?.trim() ||
      "The requester has shared more inside this request. Open it to read the full story.",
    providerName: request.providerName,
    state: request.state,
    targetLabel: formatNaira(request.targetKobo),
    fundedLabel: formatNaira(request.fundedKobo),
    remainingLabel: formatNaira(request.remainingKobo),
    percent: fundingPercent(request.fundedKobo, request.targetKobo),
    verified:
      request.verificationStatus === "verified" ||
      request.verificationStatus === "approved",
    verificationLabel: verificationLabel(request.verificationStatus),
    statusLabel: requestStatusLabel(request.status),
    submittedLabel: submittedLabel(request.submittedAt),
    dueLabel: dueDateLabel(request.dueDate),
    savedByMe: request.savedByMe,
    canHelp: isOpenForHelp(request),
  };
}

/** A skipped card, remembered so Undo can put it back where it was. */
export interface SkippedRequest {
  request: DiscoverRequest;
  index: number;
}

/** Removes a skipped request from the deck and reports where it sat. */
export function skipRequest(
  requests: DiscoverRequest[],
  id: string,
): { requests: DiscoverRequest[]; skipped: SkippedRequest | null } {
  const index = requests.findIndex((item) => item.id === id);
  if (index < 0) return { requests, skipped: null };
  const next = requests.filter((item) => item.id !== id);
  return { requests: next, skipped: { request: requests[index], index } };
}

/** Puts a skipped request back in its original position, once. */
export function restoreSkipped(
  requests: DiscoverRequest[],
  skipped: SkippedRequest | null,
): DiscoverRequest[] {
  if (!skipped) return requests;
  if (requests.some((item) => item.id === skipped.request.id)) return requests;
  const index = Math.max(0, Math.min(skipped.index, requests.length));
  return [...requests.slice(0, index), skipped.request, ...requests.slice(index)];
}

/** Updates the bookmark flag after the server confirms the save. */
export function setSavedInList(
  requests: DiscoverRequest[],
  id: string,
  savedByMe: boolean,
): DiscoverRequest[] {
  return requests.map((item) => (item.id === id ? { ...item, savedByMe } : item));
}

/** Replaces one row after a fresh server read (progress, status, totals). */
export function replaceInList(
  requests: DiscoverRequest[],
  updated: DiscoverRequest,
): DiscoverRequest[] {
  return requests.map((item) => (item.id === updated.id ? updated : item));
}

/* --------------------------------------------------------------------------
 * My Bills: the signed-in account's own submitted bill requests.
 * ------------------------------------------------------------------------ */

/** A read that never settles must not leave the screen spinning forever. */
const MY_BILLS_TIMEOUT_MS = 15_000;

/** The columns the requester's own rows expose (never evidence or contacts). */
const MY_BILLS_COLUMNS =
  "id, requester_id, display_name, category, amount_kobo, currency, issuer_name, explanation, due_date, status, submitted_at, created_at";

class MyBillsTimeoutError extends Error {}

/** Rejects a stalled lookup so the screen can offer a retry instead of hanging. */
function withLookupTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new MyBillsTimeoutError("My Bills lookup timed out."));
    }, ms);
    promise.then(
      (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      },
      (reason) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(reason);
      },
    );
  });
}

/** The explicit outcome of a My Bills read. Never infer it from row count. */
export interface MyBillsResult {
  requests: DiscoverRequest[];
  error: string | null;
  status: "ok" | "error";
  /** True when nobody is signed in, so nothing was looked up. */
  signedOut: boolean;
}

const MY_BILLS_TIMEOUT_TEXT =
  "Your bills took too long to load. Check your connection and try again.";
const MY_BILLS_FAILED_TEXT = "We could not load your bills right now. Please try again.";
const MY_BILLS_REFUSED_TEXT =
  "We could not open your bills with this account. Sign in again, then retry.";

function myBillsErrorText(error: unknown): string {
  if (error instanceof MyBillsTimeoutError) return MY_BILLS_TIMEOUT_TEXT;
  if (isPermissionFailure(error)) return MY_BILLS_REFUSED_TEXT;
  return MY_BILLS_FAILED_TEXT;
}

/** Reads a trimmed string, or null. */
function ownText(row: Record<string, unknown>, ...keys: string[]): string | null {
  for (const key of keys) {
    const value = row[key];
    if (typeof value === "string" && value.trim().length > 0) return value.trim();
  }
  return null;
}

/** Reads an integer (kobo), or 0. */
function ownInt(row: Record<string, unknown>, ...keys: string[]): number {
  for (const key of keys) {
    const value = row[key];
    const numeric = typeof value === "number" ? value : Number(value);
    if (Number.isFinite(numeric)) return Math.trunc(numeric);
  }
  return 0;
}

function ownCategory(value: string | null): BillCategory {
  return value && value in CATEGORY_LABELS ? (value as BillCategory) : "other";
}

/** Shapes one of my own rows into the same card model Discover uses. */
function myBillFromRow(row: Record<string, unknown>): DiscoverRequest {
  const targetKobo = Math.max(0, ownInt(row, "amount_kobo"));
  const fundedKobo = Math.max(0, ownInt(row, "funded_kobo"));
  const remainingKobo = Math.max(0, targetKobo - fundedKobo);
  return {
    id: ownText(row, "id") ?? "",
    requesterName: ownText(row, "display_name"),
    avatarUrl: null,
    category: ownCategory(ownText(row, "category")),
    summary: ownText(row, "explanation", "summary"),
    providerName: ownText(row, "issuer_name", "provider_name"),
    targetKobo,
    fundedKobo,
    remainingKobo,
    currency: ownText(row, "currency") ?? "NGN",
    verificationStatus: ownText(row, "verification_status", "review_status") ?? "submitted",
    status: ownText(row, "status") ?? "submitted",
    state: ownText(row, "state"),
    dueDate: ownText(row, "due_date"),
    submittedAt: ownText(row, "submitted_at", "created_at"),
    savedByMe: false,
  };
}

/**
 * The signed-in account's own submitted bill requests, newest first.
 *
 * A refused, failed or timed-out read always returns `status: "error"` with a
 * message — never an empty list — so the screen can show a retryable error
 * instead of pretending the account has submitted nothing.
 */
export async function loadMyBills(limit = 40): Promise<MyBillsResult> {
  try {
    const db = requireBackend();
    const auth = await withLookupTimeout(db.auth.getUser(), MY_BILLS_TIMEOUT_MS);
    if (auth.error) {
      reportFailure(auth.error);
      return {
        requests: [],
        error: myBillsErrorText(auth.error),
        status: "error",
        signedOut: false,
      };
    }

    const viewerId = auth.data.user?.id ?? null;
    if (!viewerId) {
      return { requests: [], error: null, status: "ok", signedOut: true };
    }

    const { data, error } = await withLookupTimeout(
      (async () =>
        db
          .from("bill_requests")
          .select(MY_BILLS_COLUMNS)
          .eq("requester_id", viewerId)
          .order("created_at", { ascending: false })
          .limit(limit))(),
      MY_BILLS_TIMEOUT_MS,
    );

    if (error) {
      reportFailure(error);
      return {
        requests: [],
        error: myBillsErrorText(error),
        status: "error",
        signedOut: false,
      };
    }
    reportNetworkReachable();

    const requests = ((data ?? []) as Record<string, unknown>[])
      .map(myBillFromRow)
      .filter((request) => request.id.length > 0);

    return { requests, error: null, status: "ok", signedOut: false };
  } catch (error) {
    reportFailure(error);
    return {
      requests: [],
      error: myBillsErrorText(error),
      status: "error",
      signedOut: false,
    };
  }
}
