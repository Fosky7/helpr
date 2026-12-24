/**
 * Helpr: presentation helpers for Discover, bill details and Saved.
 *
 * Nothing here decides a request's approval, funding totals, verification
 * badge or status — those come from the row the server returned (see
 * lib/discover.ts). These helpers only shape an approved request into the
 * calm, dignified card a donor sees, and keep the skip / undo deck coherent.
 */

import {
  CATEGORY_LABELS,
  requestStatusLabel,
  verificationLabel,
  type BillCategory,
  type DiscoverRequest,
} from "@/lib/discover";
import { formatNaira, fundingPercent } from "@/lib/money";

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
