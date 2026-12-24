/**
 * Helpr money handling.
 *
 * NGN only, and every amount is an exact integer number of kobo — never a
 * floating naira value. The server is still the authority for funding totals
 * and payment amounts; these helpers only format and validate what the user
 * types or picks so the number that reaches Paystack is the one the donor
 * confirmed.
 */

export const CURRENCY_CODE = "NGN" as const;

/** Smallest contribution Helpr accepts: ₦100. */
export const MIN_CONTRIBUTION_KOBO = 100 * 100;
/** Largest single contribution Helpr accepts: ₦10,000,000. */
export const MAX_CONTRIBUTION_KOBO = 10_000_000 * 100;

const DEFAULT_SUGGESTIONS = [
  5 * 100,
  10 * 100,
  25 * 100,
  50 * 100,
  100 * 100,
] as const;

/**
 * Trimmed, positive, integer kobo. Returns 0 for anything malformed so a
 * negative or NaN amount can never reach a payment request.
 */
export function toKobo(value: unknown): number {
  const numeric = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(numeric)) return 0;
  const truncated = Math.trunc(numeric);
  return truncated > 0 ? truncated : 0;
}

/** True when a value is a safe integer number of kobo within Helpr's limits. */
export function isSafeKobo(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value > 0 &&
    value <= Number.MAX_SAFE_INTEGER
  );
}

/** ₦12,500.00 — grouping, always two decimal places, no currency conversion. */
export function formatNaira(kobo: number): string {
  const amount = toKobo(kobo);
  const naira = Math.floor(amount / 100);
  const remainder = amount % 100;
  const grouped = naira.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `\u20A6${grouped}.${remainder.toString().padStart(2, "0")}`;
}

/** Alias kept readable at call sites that already think in kobo. */
export const formatKobo = formatNaira;

/** "5000.50" -> integer kobo, or null when the text is not a valid amount. */
export function parseNairaToKobo(input: string): number | null {
  const cleaned = input.replace(/[\s,\u20A6]/g, "").trim();
  if (cleaned.length === 0) return null;
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const [whole, fraction = ""] = cleaned.split(".");
  const kobo = Math.trunc(Number(whole)) * 100 + Math.trunc(Number(fraction.padEnd(2, "0")));
  if (!Number.isSafeInteger(kobo) || kobo <= 0) return null;
  return kobo;
}

/** Integer kobo as an editable naira string, e.g. 500000 -> "5000". */
export function koboToInput(kobo: number): string {
  const amount = toKobo(kobo);
  if (amount === 0) return "";
  const naira = Math.floor(amount / 100);
  const remainder = amount % 100;
  return remainder === 0 ? String(naira) : `${naira}.${remainder.toString().padStart(2, "0")}`;
}

/**
 * Configurable suggested amounts. They come from build-time configuration
 * (`EXPO_PUBLIC_SUGGESTED_CONTRIBUTIONS_KOBO`, comma-separated kobo) so they
 * are not hard-coded throughout the app, and always fall back to sensible
 * values when nothing is configured.
 */
export function suggestedContributionKobo(): number[] {
  const raw = (process.env.EXPO_PUBLIC_SUGGESTED_CONTRIBUTIONS_KOBO ?? "").trim();
  if (raw.length > 0) {
    const parsed = raw
      .split(",")
      .map((part) => toKobo(part.trim()))
      .filter((amount) => amount >= MIN_CONTRIBUTION_KOBO && amount <= MAX_CONTRIBUTION_KOBO);
    if (parsed.length > 0) return parsed;
  }
  return [...DEFAULT_SUGGESTIONS];
}

/** The smallest of a set of suggestions that still fits what is outstanding. */
export function suggestionThatFits(
  suggestions: number[],
  remainingKobo: number,
): number | null {
  const remaining = toKobo(remainingKobo);
  if (remaining <= 0) return null;
  const fitting = suggestions.filter((amount) => amount <= remaining);
  return fitting.length > 0 ? Math.min(...fitting) : Math.min(remaining, MAX_CONTRIBUTION_KOBO);
}

/**
 * Validates a contribution the donor confirmed, against the amount still
 * outstanding on the request. Returns a plain sentence, or null when fine.
 */
export function contributionProblem(
  kobo: number,
  remainingKobo?: number | null,
): string | null {
  if (!isSafeKobo(kobo)) return "Enter an amount in naira, for example 5000.";
  if (kobo < MIN_CONTRIBUTION_KOBO) {
    return `The smallest contribution is ${formatNaira(MIN_CONTRIBUTION_KOBO)}.`;
  }
  if (kobo > MAX_CONTRIBUTION_KOBO) {
    return `A single contribution cannot be more than ${formatNaira(MAX_CONTRIBUTION_KOBO)}.`;
  }
  if (remainingKobo !== null && remainingKobo !== undefined) {
    const remaining = toKobo(remainingKobo);
    if (remaining > 0 && kobo > remaining) {
      return `This bill only needs ${formatNaira(remaining)} more.`;
    }
  }
  return null;
}

/** How far along a bill is, clamped to 0–100 for a progress bar. */
export function fundingPercent(fundedKobo: number, targetKobo: number): number {
  const target = toKobo(targetKobo);
  if (target <= 0) return 0;
  const funded = toKobo(fundedKobo);
  return Math.max(0, Math.min(100, Math.round((funded / target) * 100)));
}
