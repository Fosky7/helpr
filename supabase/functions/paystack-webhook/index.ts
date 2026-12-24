// supabase/functions/paystack-webhook/index.ts
// Helpr: receive Paystack webhook events and confirm payments idempotently.
//
// Security model:
//   * Every call must carry a valid x-paystack-signature, an HMAC-SHA512 of the
//     exact raw request body keyed with PAYSTACK_SECRET_KEY. Invalid or missing
//     signatures are rejected before any database work.
//   * The raw body is never stored; only a SHA-256 digest and the fields Helpr
//     needs are recorded in payment_events.
//   * Each delivery is claimed under a unique dedupe key (event + reference) so
//     a repeated webhook produces no second ledger entry.
//   * Payment confirmation goes through confirm_payment_success, which is itself
//     idempotent and re-checks the amount against the confirmed total.

import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";

const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "x-paystack-signature, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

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

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function sha512Hex(secret: string, body: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-512" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body));
  return Array.from(new Uint8Array(signature))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

async function sha256Hex(body: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body));
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function asInteger(value: unknown): number | null {
  if (typeof value === "number" && Number.isSafeInteger(value)) return value;
  if (typeof value === "string" && /^\d+$/.test(value.trim())) {
    const parsed = Number(value.trim());
    return Number.isSafeInteger(parsed) ? parsed : null;
  }
  return null;
}

function asText(value: unknown): string | null {
  if (typeof value === "string" && value.trim().length > 0) return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

function asIsoDate(value: unknown): string | null {
  if (typeof value !== "string" || value.trim().length === 0) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

type PaystackEvent = {
  event?: string;
  data?: {
    id?: number | string;
    reference?: string;
    status?: string;
    amount?: number | string;
    currency?: string;
    paid_at?: string;
    channel?: string;
    gateway_response?: string;
    fees?: number | string;
  };
};

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);

  const secret = env("PAYSTACK_SECRET_KEY");
  if (!secret) return json({ error: "Payments are not configured yet." }, 503);

  const supabase = adminClient();
  if (!supabase) return json({ error: "The payment service is not available right now." }, 503);

  // Read the raw body once so the signature is checked over the exact bytes.
  const rawBody = await req.text();
  if (!rawBody || rawBody.trim().length === 0) {
    return json({ error: "The request body is empty." }, 400);
  }

  const providedSignature =
    req.headers.get("x-paystack-signature") ?? req.headers.get("X-Paystack-Signature") ?? "";
  const normalized = providedSignature.trim().toLowerCase();
  if (!/^[a-f0-9]{128}$/.test(normalized)) {
    return json({ error: "Missing or malformed webhook signature." }, 401);
  }

  const expectedSignature = await sha512Hex(secret, rawBody);
  if (!timingSafeEqual(normalized, expectedSignature)) {
    return json({ error: "Invalid webhook signature." }, 401);
  }

  let event: PaystackEvent;
  try {
    event = JSON.parse(rawBody) as PaystackEvent;
  } catch {
    return json({ error: "The webhook payload could not be read." }, 400);
  }

  const eventType = asText(event.event) ?? "unknown";
  const data = event.data ?? {};
  const reference = asText(data.reference);
  const transactionId = asText(data.id);
  const amountKobo = asInteger(data.amount);
  const payloadSha = await sha256Hex(rawBody);

  if (!reference) {
    return json({ error: "The webhook event has no payment reference." }, 400);
  }

  // One dedupe key per Paystack event + reference. Replays collide on the unique
  // constraint and are answered without touching the ledger again.
  const dedupeKey = `webhook:${eventType}:${reference}:${transactionId ?? "noid"}`.slice(0, 200);
  const claimed = await supabase.rpc("claim_payment_event", {
    p_dedupe_key: dedupeKey,
    p_source: "webhook",
    p_event_type: eventType,
    p_reference: reference,
    p_amount_kobo: amountKobo && amountKobo > 0 ? amountKobo : null,
    p_payload_sha256: payloadSha,
    p_detail: {
      transaction_id: transactionId,
      currency: asText(data.currency),
      status: asText(data.status),
    },
  });
  if (claimed.error) {
    return json({ error: claimed.error.message }, 500);
  }
  const eventId = (claimed.data as string | null) ?? null;
  if (!eventId) {
    // Duplicate delivery: already recorded and processed once.
    return json({ received: true, duplicate: true });
  }

  async function finish(outcome: "processed" | "ignored" | "rejected", detail: Record<string, unknown>) {
    await supabase.rpc("finish_payment_event", {
      p_event_id: eventId,
      p_outcome: outcome,
      p_detail: detail,
    });
  }

  if (eventType === "charge.success") {
    const currency = (asText(data.currency) ?? "NGN").toUpperCase();
    if (currency !== "NGN") {
      await finish("rejected", { reason: "unsupported_currency", currency });
      return json({ error: "Only NGN payments are accepted." }, 400);
    }
    if (data.status && data.status !== "success") {
      await finish("ignored", { reason: "not_successful", status: data.status });
      return json({ received: true, ignored: true });
    }
    if (!transactionId || !amountKobo || amountKobo <= 0) {
      await finish("rejected", { reason: "incomplete_payload" });
      return json({ error: "The payment payload is incomplete." }, 400);
    }

    const confirmed = await supabase.rpc("confirm_payment_success", {
      p_reference: reference,
      p_transaction_id: transactionId,
      p_amount_kobo: amountKobo,
      p_paid_at: asIsoDate(data.paid_at) ?? new Date().toISOString(),
      p_channel: asText(data.channel),
      p_gateway_response: asText(data.gateway_response),
    });
    if (confirmed.error) {
      await finish("rejected", { reason: confirmed.error.message });
      // Unknown reference or amount mismatch: reject so the discrepancy surfaces.
      return json({ error: confirmed.error.message }, 400);
    }

    await finish("processed", {
      transaction_id: transactionId,
      amount_kobo: amountKobo,
      contribution_id: (confirmed.data as Record<string, unknown> | null)?.contribution_id ?? null,
    });
    return json({ received: true, processed: true });
  }

  if (eventType === "charge.failed" || eventType === "charge.abandoned") {
    const failed = await supabase.rpc("mark_payment_failed", {
      p_reference: reference,
      p_reason: asText(data.gateway_response) ?? "Payment was not completed.",
    });
    if (failed.error) {
      await finish("rejected", { reason: failed.error.message });
      return json({ error: failed.error.message }, 400);
    }
    await finish("processed", { failure: true });
    return json({ received: true, processed: true });
  }

  await finish("ignored", { reason: "unhandled_event_type", event_type: eventType });
  return json({ received: true, ignored: true });
});
