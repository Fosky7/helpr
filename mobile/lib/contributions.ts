/**
 * Helpr: the contribution panel's data layer.
 *
 * A right swipe is an expression of interest only. Nothing in this file can
 * charge a donor: money only moves through the Paystack flow on the trusted
 * backend, and a contribution is only treated as paid once the server has
 * verified it with Paystack.
 *
 * Every amount handled here is an exact integer number of kobo, NGN only.
 */

import { requireBackend } from "@/lib/backend";

/** The configurable limits, suggested chips and disclosed fee. */
export interface ContributionSettings {
  currency: "NGN";
  minKobo: number;
  maxKobo: number;
  suggestedKobo: number[];
  /** Basis points added to a contribution, disclosed before payment. */
  feeBps: number;
  feeFlatKobo: number;
}

/**
 * Last-resort defaults, used only when the backend cannot be reached. The real
 * values live in the `payment_settings` row and are read on every panel open,
 * so the suggested amounts are configurable and never hard-coded in the UI.
 */
export const DEFAULT_CONTRIBUTION_SETTINGS: ContributionSettings = {
  currency: "NGN",
  minKobo: 10000,
  maxKobo: 50000000,
  suggestedKobo: [200000, 500000, 1000000, 2500000, 5000000],
  feeBps: 0,
  feeFlatKobo: 0,
};

function toInt(value: unknown, fallback = 0): number {
  const asNumber = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(asNumber)) return fallback;
  return Math.trunc(asNumber);
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(Math.max(value, low), high);
}

/** "₦5,000.00" — naira only, always two decimal places. */
export function formatNaira(kobo: number): string {
  const safe = Number.isFinite(kobo) ? Math.max(0, Math.round(kobo)) : 0;
  const naira = Math.floor(safe / 100);
  const koboPart = safe % 100;
  const grouped = String(naira).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `₦${grouped}.${String(koboPart).padStart(2, "0")}`;
}

/**
 * Turns what the donor typed into kobo. Returns null for anything that is not a
 * clean positive naira amount, so a malformed entry can never reach Paystack.
 */
export function parseNairaToKobo(input: string): number | null {
  const cleaned = input.replace(/[₦,\s]/g, "");
  if (cleaned.length === 0) return null;
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;

  const [wholePart, fractionPart = ""] = cleaned.split(".");
  const whole = Number(wholePart);
  if (!Number.isSafeInteger(whole) || whole < 0) return null;

  const kobo = whole * 100 + Number((fractionPart + "00").slice(0, 2));
  if (!Number.isSafeInteger(kobo) || kobo <= 0) return null;
  return kobo;
}

/** The fee Helpr discloses to the donor for a given contribution amount. */
export function computeFeeKobo(amountKobo: number, settings: ContributionSettings): number {
  if (!Number.isFinite(amountKobo) || amountKobo <= 0) return 0;
  const rate = Math.ceil((amountKobo * settings.feeBps) / 10000);
  return Math.max(0, rate + settings.feeFlatKobo);
}

/** What the donor will actually be charged: the contribution plus the fee. */
export function totalChargedKobo(amountKobo: number, settings: ContributionSettings): number {
  const base = Number.isFinite(amountKobo) ? Math.max(0, Math.round(amountKobo)) : 0;
  return base + computeFeeKobo(base, settings);
}

export type AmountCheck = { ok: true } | { ok: false; message: string };

/**
 * Mirrors the backend rules so the panel can explain a problem before payment.
 * The backend still re-checks everything; this is never the authority.
 */
export function checkContributionAmount(
  amountKobo: number | null,
  settings: ContributionSettings,
  remainingKobo?: number | null,
): AmountCheck {
  if (amountKobo === null || !Number.isFinite(amountKobo) || amountKobo <= 0) {
    return { ok: false, message: "Enter how much you would like to give." };
  }
  if (amountKobo < settings.minKobo) {
    return { ok: false, message: `The smallest contribution is ${formatNaira(settings.minKobo)}.` };
  }
  if (amountKobo > settings.maxKobo) {
    return { ok: false, message: `The largest single contribution is ${formatNaira(settings.maxKobo)}.` };
  }
  if (typeof remainingKobo === "number" && remainingKobo > 0 && amountKobo > remainingKobo) {
    return { ok: false, message: `Only ${formatNaira(remainingKobo)} is still needed for this bill.` };
  }
  return { ok: true };
}

interface PaymentSettingsRow {
  currency: string | null;
  min_contribution_kobo: number | string | null;
  max_contribution_kobo: number | string | null;
  suggested_amounts_kobo: (number | string)[] | null;
  donor_fee_bps: number | string | null;
  donor_fee_flat_kobo: number | string | null;
}

/** Reads the configurable limits and suggested amounts from the backend. */
export async function loadContributionSettings(): Promise<ContributionSettings> {
  try {
    const db = requireBackend();
    const { data, error } = await db
      .from("payment_settings")
      .select(
        "currency, min_contribution_kobo, max_contribution_kobo, suggested_amounts_kobo, donor_fee_bps, donor_fee_flat_kobo",
      )
      .limit(1)
      .maybeSingle();

    if (error || !data) return DEFAULT_CONTRIBUTION_SETTINGS;

    const row = data as PaymentSettingsRow;
    const minKobo = toInt(row.min_contribution_kobo, DEFAULT_CONTRIBUTION_SETTINGS.minKobo);
    const maxKobo = toInt(row.max_contribution_kobo, DEFAULT_CONTRIBUTION_SETTINGS.maxKobo);
    const suggested = (row.suggested_amounts_kobo ?? [])
      .map((value) => toInt(value, 0))
      .filter((value) => value > 0);

    return {
      currency: "NGN",
      minKobo: minKobo > 0 ? minKobo : DEFAULT_CONTRIBUTION_SETTINGS.minKobo,
      maxKobo: maxKobo >= minKobo && maxKobo > 0 ? maxKobo : DEFAULT_CONTRIBUTION_SETTINGS.maxKobo,
      suggestedKobo: suggested.length > 0 ? suggested : DEFAULT_CONTRIBUTION_SETTINGS.suggestedKobo,
      feeBps: clamp(toInt(row.donor_fee_bps, 0), 0, 1000),
      feeFlatKobo: Math.max(0, toInt(row.donor_fee_flat_kobo, 0)),
    };
  } catch {
    return DEFAULT_CONTRIBUTION_SETTINGS;
  }
}

/** A right swipe the donor has not finished with yet. */
export type ContributionIntentStatus = "open" | "contributed" | "dismissed" | "expired";

export interface ContributionIntent {
  id: string;
  billRequestId: string;
  amountKobo: number | null;
  status: ContributionIntentStatus;
  contributionId: string | null;
  createdAt: string;
}

interface IntentRow {
  id: string;
  donor_id: string;
  bill_request_id: string;
  amount_kobo: number | string | null;
  currency: string;
  status: string;
  contribution_id: string | null;
  created_at: string;
  updated_at: string;
}

function mapIntent(row: IntentRow): ContributionIntent {
  const raw = row.amount_kobo;
  const amountKobo = raw === null || raw === undefined ? null : toInt(raw, 0) || null;
  const status: ContributionIntentStatus =
    row.status === "contributed" || row.status === "dismissed" || row.status === "expired"
      ? row.status
      : "open";

  return {
    id: row.id,
    billRequestId: row.bill_request_id,
    amountKobo,
    status,
    contributionId: row.contribution_id,
    createdAt: row.created_at,
  };
}

function firstRow(data: unknown): IntentRow | null {
  if (Array.isArray(data)) {
    return (data[0] as IntentRow | undefined) ?? null;
  }
  return (data as IntentRow | null) ?? null;
}

/**
 * Records the donor's interest after a right swipe. This never charges anyone
 * and never creates a payment — it only remembers that the donor wanted to help
 * with this bill. Swiping right twice reuses the same open intent.
 */
export async function expressContributionInterest(
  billRequestId: string,
  amountKobo?: number | null,
): Promise<ContributionIntent> {
  const db = requireBackend();
  const amount = typeof amountKobo === "number" && Number.isFinite(amountKobo) ? Math.round(amountKobo) : null;

  const { data, error } = await db.rpc("express_contribution_interest", {
    p_bill_request_id: billRequestId,
    p_amount_kobo: amount,
  });

  if (error) throw new Error(error.message);
  const row = firstRow(data);
  if (!row) throw new Error("We could not record your interest. Please try again.");
  return mapIntent(row);
}

/** Closes the contribution panel without giving. */
export async function dismissContributionInterest(intentId: string): Promise<ContributionIntent> {
  const db = requireBackend();
  const { data, error } = await db.rpc("dismiss_contribution_interest", {
    p_intent_id: intentId,
  });

  if (error) throw new Error(error.message);
  const row = firstRow(data);
  if (!row) throw new Error("We could not close that request. Please try again.");
  return mapIntent(row);
}
