// supabase/functions/paystack-verify/index.ts
// Helpr: verify a Paystack payment reference with the server.
//
// The donor returns from the Paystack checkout page with a reference. The app
// never decides that a payment succeeded: it asks this function, which calls
// Paystack's own verify endpoint with the secret key and only then confirms the
// contribution. A reference Paystack reports as not completed is closed as a
// failed attempt so the donor can retry with a fresh reference.

import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";

const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const PAYSTACK_BASE = "https://api.paystack.co";
const REFERENCE_RE = /^[A-Za-z0-9._=-]{6,100}$/;
const UUID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}

function env(name: string): string | null {
  const value = Deno.env.get(name);
  return value && value.trim().length > 0 ? value.trim() : null;
}

function adminClient(): SupabaseClient | null {
  const url = env("SUPABASE_URL");
  const key = env("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) return null;
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

function bearer(req: Request): string | null {
  const header = req.headers.get("Authorization") ?? req.headers.get("authorization");
  if (!header) return null;
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

function asText(value: unknown): string | null {
  if (typeof value === "string" && value.trim().length > 0) return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

function asInteger(value: unknown): number | null {
  if (typeof value === "number" && Number.isSafeInteger(value)) return value;
  if (typeof value === "string" && /^\d+$/.test(value.trim())) {
    const parsed = Number(value.trim());
    return Number.isSafeInteger(parsed) ? parsed : null;
  }
  return null;
}

function asIsoDate(value: unknown): string | null {
  if (typeof value !== "string" || value.trim().length === 0) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

type Row = Record<string, unknown>;

function firstRow(data: unknown): Row | null {
  if (Array.isArray(data)) return (data[0] as Row | undefined) ?? null;
  return (data as Row | null) ?? null;
}

function contributionRecord(row: Row | null) {
  if (!row) return null;
  return {
    id: asText(row.id),
    billRequestId: asText(row.bill_request_id),
    amountKobo: asInteger(row.amount_kobo) ?? 0,
    feeKobo: asInteger(row.fee_kobo) ?? 0,
    totalKobo: asInteger(row.total_charged_kobo) ?? 0,
    status: asText(row.status) ?? "initiated",
    failureReason: asText(row.failure_reason),
  };
}

function attemptRecord(row: Row | null) {
  if (!row) return null;
  return {
    id: asText(row.id),
    reference: asText(row.reference),
    status: asText(row.status) ?? "initialized",
    amountKobo: asInteger(row.amount_kobo) ?? 0,
    authorizationUrl: asText(row.authorization_url),
    accessCode: asText(row.access_code),
  };
}

interface PaystackVerifyPayload {
  status?: boolean;
  message?: string;
  data?: {
    id?: number | string;
    status?: string;
    reference?: string;
    amount?: number | string;
    currency?: string;
    paid_at?: string;
    channel?: string;
    gateway_response?: string;
  };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);

  const secret = env("PAYSTACK_SECRET_KEY");
  if (!secret) return json({ error: "Payments are not configured yet." }, 503);

  const supabase = adminClient();
  if (!supabase) return json({ error: "The payment service is not available right now." }, 503);

  const token = bearer(req);
  if (!token) return json({ error: "Sign in to check a payment." }, 401);
  const { data: userData, error: userError } = await supabase.auth.getUser(token);
  const donor = userData?.user;
  if (userError || !donor) return json({ error: "Sign in to check a payment." }, 401);

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return json({ error: "The request could not be read." }, 400);
  }

  let reference = typeof body.reference === "string" ? body.reference.trim() : "";

  // A contribution id is accepted as a convenience: the newest attempt is used.
  if (!REFERENCE_RE.test(reference)) {
    const contributionId = typeof body.contributionId === "string" ? body.contributionId.trim() : "";
    if (!UUID_RE.test(contributionId)) {
      return json({ error: "A payment reference is required." }, 400);
    }
    const { data: contributionRow, error: contributionError } = await supabase
      .from("contributions")
      .select("id, donor_id, status")
      .eq("id", contributionId)
      .maybeSingle();
    if (contributionError) return json({ error: "The contribution could not be read." }, 500);
    if (!contributionRow || contributionRow.donor_id !== donor.id) {
      return json({ error: "That contribution was not found." }, 404);
    }
    const { data: attemptRows, error: attemptError } = await supabase
      .from("payment_attempts")
      .select("*")
      .eq("contribution_id", contributionId)
      .order("created_at", { ascending: false })
      .limit(1);
    if (attemptError) return json({ error: "The payment could not be read." }, 500);
    const latest = firstRow(attemptRows);
    if (!latest) {
      return json({
        reference: null,
        status: contributionRow.status === "paid_verified" ? "paid" : "pending",
        paid: contributionRow.status === "paid_verified",
        retryable: contributionRow.status !== "paid_verified",
        message: null,
        attempt: null,
        contribution: contributionRecord(contributionRow as Row),
      });
    }
    reference = asText(latest.reference) ?? "";
    if (!REFERENCE_RE.test(reference)) {
      return json({ error: "The payment reference is not valid." }, 400);
    }
  }

  // 1. Find the attempt, and make sure it belongs to this donor.
  const { data: attemptData, error: attemptError } = await supabase
    .from("payment_attempts")
    .select("*")
    .eq("reference", reference)
    .maybeSingle();
  if (attemptError) return json({ error: "The payment could not be read." }, 500);
  const attempt = attemptData as Row | null;
  if (!attempt) return json({ error: "Unknown payment reference." }, 404);

  const { data: contributionData, error: contributionError } = await supabase
    .from("contributions")
    .select("*")
    .eq("id", attempt.contribution_id as string)
    .maybeSingle();
  if (contributionError || !contributionData) {
    return json({ error: "The contribution could not be read." }, 500);
  }
  const contribution = contributionData as Row;
  if (contribution.donor_id !== donor.id) {
    return json({ error: "This payment does not belong to your account." }, 403);
  }

  // 2. Already confirmed: answer from our own records, no Paystack call needed.
  if (attempt.status === "paid") {
    return json({
      reference,
      status: "paid",
      paid: true,
      retryable: false,
      message: null,
      attempt: attemptRecord(attempt),
      contribution: contributionRecord(contribution),
    });
  }

  // 3. Ask Paystack what really happened to this reference.
  let verifyResponse: Response;
  try {
    verifyResponse = await fetch(
      `${PAYSTACK_BASE}/transaction/verify/${encodeURIComponent(reference)}`,
      {
        method: "GET",
        headers: {
          Authorization: `Bearer ${secret}`,
          "Content-Type": "application/json",
        },
      },
    );
  } catch {
    return json({ error: "Paystack could not be reached. Please try again." }, 502);
  }

  let rawText = "";
  try {
    rawText = await verifyResponse.text();
  } catch {
    return json({ error: "Paystack returned an unreadable response." }, 502);
  }

  let payload: PaystackVerifyPayload;
  try {
    payload = JSON.parse(rawText) as PaystackVerifyPayload;
  } catch {
    return json({ error: "Paystack returned an unreadable response." }, 502);
  }

  const data = payload.data ?? {};
  if (!verifyResponse.ok || payload.status !== true || !asText(data.status)) {
    // Unknown or unavailable: leave the attempt open so the donor can try again.
    return json({ error: payload.message ?? "Paystack could not confirm this payment." }, 502);
  }

  const paystackStatus = (asText(data.status) ?? "").toLowerCase();
  const transactionId = asText(data.id);
  const verifiedAmount = asInteger(data.amount);
  const expectedAmount = asInteger(attempt.amount_kobo);

  if (paystackStatus === "success") {
    const currency = (asText(data.currency) ?? "NGN").toUpperCase();
    if (currency !== "NGN") {
      return json({ error: "Only NGN payments are accepted." }, 400);
    }
    if (!transactionId || verifiedAmount === null || verifiedAmount <= 0) {
      return json({ error: "Paystack did not return a complete confirmation." }, 502);
    }
    if (expectedAmount === null || verifiedAmount !== expectedAmount) {
      return json({ error: "The amount Paystack confirmed does not match this payment." }, 400);
    }

    const confirmed = await supabase.rpc("confirm_payment_success", {
      p_reference: reference,
      p_transaction_id: transactionId,
      p_amount_kobo: verifiedAmount,
      p_paid_at: asIsoDate(data.paid_at) ?? new Date().toISOString(),
      p_channel: asText(data.channel),
      p_gateway_response: asText(data.gateway_response),
    });
    if (confirmed.error) {
      return json({ error: confirmed.error.message }, 400);
    }

    const paidAttempt = firstRow(confirmed.data) ?? { ...attempt, status: "paid" };
    const { data: freshContribution } = await supabase
      .from("contributions")
      .select("*")
      .eq("id", attempt.contribution_id as string)
      .maybeSingle();

    return json({
      reference,
      status: "paid",
      paid: true,
      retryable: false,
      message: null,
      attempt: attemptRecord(paidAttempt),
      contribution: contributionRecord((freshContribution as Row | null) ?? contribution),
    });
  }

  if (paystackStatus === "failed" || paystackStatus === "abandoned" || paystackStatus === "reversed") {
    const reason = asText(data.gateway_response) ?? "The payment was not completed. You can try again.";
    const failed = await supabase.rpc("mark_payment_failed", {
      p_reference: reference,
      p_reason: reason,
    });
    if (failed.error) {
      return json({ error: failed.error.message }, 400);
    }

    const failedAttempt = firstRow(failed.data) ?? { ...attempt, status: "failed" };
    const { data: freshContribution } = await supabase
      .from("contributions")
      .select("*")
      .eq("id", attempt.contribution_id as string)
      .maybeSingle();

    return json({
      reference,
      status: "failed",
      paid: false,
      retryable: true,
      message: reason,
      attempt: attemptRecord(failedAttempt),
      contribution: contributionRecord((freshContribution as Row | null) ?? contribution),
    });
  }

  // Not finished yet: the attempt stays open and the donor may check again.
  return json({
    reference,
    status: "pending",
    paid: false,
    retryable: true,
    message: "Your payment is still being confirmed. Check again in a moment.",
    attempt: attemptRecord(attempt),
    contribution: contributionRecord(contribution),
  });
});
