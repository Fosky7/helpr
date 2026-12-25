/**
 * Helpr: pure helpers for the Home tab.
 *
 * Nothing here talks to the network — the rows come from `@/lib/discover` and
 * `@/lib/activity`. These functions only shape what Home shows: the greeting
 * name, the confirmed total given, how close an open bill is to being covered
 * and which bills still need help.
 */

import type { Session } from "@supabase/supabase-js";
import type { ContributionStatus } from "@/lib/activity";
import { CATEGORY_LABELS, type DiscoverRequest } from "@/lib/discover";
import { fundingPercent } from "@/lib/money";

/** Contribution states that mean real money reached a verified bill. */
export const GIVEN_STATUSES: ContributionStatus[] = [
  "paid_verified",
  "settlement_pending",
  "settled",
];

/**
 * Home's helpers shape rows only; the connection state and its copy come from
 * `@/lib/backend`, so no placeholder connection message lives here.
 */

/** Good morning / afternoon / evening for a 24-hour clock hour. */
export function greetingForHour(hour: number): string {
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

/** A trimmed non-empty string, or null. */
export function firstText(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

/** The best available greeting name for an account. */
export function nameFromSession(session: Session | null): string | null {
  if (!session) return null;
  const meta = (session.user?.user_metadata ?? {}) as Record<string, unknown>;
  const fromMeta =
    firstText(meta.display_name) ?? firstText(meta.first_name) ?? firstText(meta.name);
  if (fromMeta) return fromMeta;
  const email = firstText(session.user?.email);
  if (!email) return null;
  const local = email.split("@")[0]?.replace(/[._-]+/g, " ").trim();
  return local && local.length >= 2 ? local : null;
}

export interface GivingTotal {
  totalGivenKobo: number;
  giftsCount: number;
}

/** Adds up only the contributions the backend confirms as real gifts. */
export function summariseGiving(
  items: { status: ContributionStatus; amountKobo: number }[],
): GivingTotal {
  let totalGivenKobo = 0;
  let giftsCount = 0;
  for (const item of items) {
    if (!GIVEN_STATUSES.includes(item.status)) continue;
    if (!Number.isFinite(item.amountKobo) || item.amountKobo <= 0) continue;
    totalGivenKobo += Math.trunc(item.amountKobo);
    giftsCount += 1;
  }
  return { totalGivenKobo, giftsCount };
}

export interface ClosestBill {
  bill: DiscoverRequest | null;
  percent: number;
}

/** Clamped 0–100 coverage of one request. */
export function coveredPercent(request: DiscoverRequest): number {
  const value = fundingPercent(request.fundedKobo, request.targetKobo);
  return Math.min(100, Math.max(0, Math.round(value)));
}

/** The open bill that is furthest along towards being fully covered. */
export function closestOpenBill(requests: DiscoverRequest[]): ClosestBill {
  let bill: DiscoverRequest | null = null;
  let percent = 0;
  for (const request of requests) {
    if (request.remainingKobo <= 0) continue;
    const value = coveredPercent(request);
    if (value > percent) {
      bill = request;
      percent = value;
    }
  }
  return { bill, percent };
}

/** Open requests that still need help, closest to being paid first. */
export function billsNeedingHelp(requests: DiscoverRequest[], limit = 2): DiscoverRequest[] {
  return requests
    .filter((request) => request.remainingKobo > 0)
    .slice()
    .sort((a, b) => coveredPercent(b) - coveredPercent(a))
    .slice(0, limit);
}

/** Who the bill belongs to, in dignified public wording. */
export function billWho(request: DiscoverRequest): string {
  return request.requesterName ?? "Someone verified by Helpr";
}

/** The public category label for a request. */
export function billCategoryLabel(request: DiscoverRequest): string {
  return CATEGORY_LABELS[request.category] ?? CATEGORY_LABELS.other;
}
