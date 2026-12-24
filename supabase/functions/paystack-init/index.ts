// supabase/functions/paystack-init/index.ts
// Helpr: start a Paystack payment for a contribution.
//
// The donor sends the bill request id and the amount they confirmed (whole
// kobo). The server validates the amount against payment_settings, creates or
// reuses the contribution, gets a Paystack reference from the database and asks
// Paystack to initialize the transaction. The secret key never leaves this
// function, and the amount sent to Paystack is exactly the confirmed total.

import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";

const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const PAYSTACK_BASE = "https://api.paystack.co";
const UUID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const CALLBACK_RE = /^(helpr:\/\/|https:\/\/([a-z0-9-]+\.)*helpr\.ng(\/|$))/i;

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

function asInteger(value: unknown): number | null {
  if (typeof value === "number" && Number.isSafeInteger(value)) return value;
  if (typeof value === "string" && /^\d+$/.test(value.trim())) {
    const parsed = Number(value.trim());
    return Number.isSafeInteger(parsed) ? parsed : null;
  }
  return null;
}

function firstRow<T>(data: T | T[] | null): T | null {
  if (Array.isArray(data)) return (data[0] as T) ?? null;
  return (data as T) ?? null;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);

  const secret = env("PAYSTACK_SECRET_KEY");
  if (!secret) return json({ error: "Payments are not configured yet." }, 503);

  const supabase = adminClient();
  if (!supabase) return json({ error: "The payment service is not available right now." }, 503);

  const token = bearer(req);
  if (!token) return json({ error: "Sign in to start a payment." }, 401);

  const { data: userData, error: userError } = await supabase.auth.getUser(token);
  const donor = userData?.user;
  if (userError || !donor) return json({ error: "Sign in to start a payment." }, 401);

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return json({ error: "The request could not be read." }, 400);
  }

  const billRequestId = typeof body.billRequestId === "string" ? body.billRequestId.trim() : "";
  if (!UUID_RE.test(billRequestId)) return json({ error: "A valid bill request is required." }, 400);

  const amountKobo = asInteger(body.amountKobo);
  if (amountKobo === null || amountKobo <= 0) {
    return json({ error: "Enter an amount to contribute." }, 400);
  }

  const callbackUrl = typeof body.callbackUrl === "string" ? body.callbackUrl.trim() : "";
  if (!callbackUrl || !CALLBACK_RE.test(callbackUrl)) {
    return json({ error: "The checkout return link is not valid." }, 400);
  }

  const idempotencyKey =
    typeof body.idempotencyKey === "string" && body.idempotencyKey.trim().length > 0
      ? body.idempotencyKey.trim().slice(0, 200)
      : null;

  // 1. Create (or reuse, via idempotency key) the pending contribution.
  const created = await supabase.rpc("create_contribution", {
    p_donor_id: donor.id,
    p_bill_request_id: billRequestId,
    p_amount_kobo: amountKobo,
    p_idempotency_key: idempotencyKey,
  });
  if (created.error || !created.data) {
    return json({ error: created.error?.message ?? "The contribution could not be created." }, 400);
  }
  const contribution = firstRow<Record<string, unknown>>(created.data);
  if (!contribution) return json({ error: "The contribution could not be created." }, 500);

  // 2. Get a Paystack reference, reusing an open attempt on a double tap.
  const attemptResult = await supabase.rpc("start_payment_attempt", {
    p_contribution_id: contribution.id,
  });
  if (attemptResult.error || !attemptResult.data) {
    return json({ error: attemptResult.error?.message ?? "The payment could not be started." }, 400);
  }
  let attempt = firstRow<Record<string, unknown>>(attemptResult.data);
  if (!attempt) return json({ error: "The payment could not be started." }, 500);

  // An open attempt that already has a checkout page is reused, never re-charged.
  if (attempt.status === "pending" && attempt.authorization_url && attempt.access_code) {
    return json({
      contribution,
      attempt,
      checkout: {
        reference: attempt.reference,
        authorizationUrl: attempt.authorization_url,
        accessCode: attempt.access_code,
      },
    });
  }

  const expected = asInteger(attempt.amount_kobo);
  if (expected === null || expected <= 0) {
    return json({ error: "The payment amount is not valid." }, 500);
  }

  // 3. Ask Paystack to initialize the transaction for the exact confirmed total.
  const email = donor.email ?? `${donor.id}@helpr.ng`;
  let paystackResponse: Response;
  try {
    paystackResponse = await fetch(`${PAYSTACK_BASE}/transaction/initialize`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${secret}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        email,
        amount: expected,
        currency: "NGN",
        reference: attempt.reference,
        callback_url: callbackUrl,
        metadata: {
          contribution_id: contribution.id,
          bill_request_id: billRequestId,
          donor_id: donor.id,
        },
      }),
    });
  } catch {
    return json({ error: "Paystack could not be reached. Please try again." }, 502);
  }

  let payload: {
    status?: boolean;
    message?: string;
    data?: { authorization_url?: string; access_code?: string; reference?: string };
  };
  try {
    payload = await paystackResponse.json();
  } catch {
    return json({ error: "Paystack returned an unreadable response." }, 502);
  }

  const data = payload.data;
  if (!paystackResponse.ok || payload.status !== true || !data?.authorization_url || !data?.access_code) {
    return json({ error: payload.message ?? "Paystack could not start this payment." }, 502);
  }
  if (data.reference && data.reference !== attempt.reference) {
    return json({ error: "Paystack returned a different reference." }, 502);
  }

  // 4. Store the checkout details so the donor can be returned to them.
  const attached = await supabase.rpc("attach_paystack_checkout", {
    p_reference: attempt.reference,
    p_access_code: data.access_code,
    p_authorization_url: data.authorization_url,
  });
  if (attached.error || !attached.data) {
    return json({ error: attached.error?.message ?? "The checkout could not be saved." }, 500);
  }
  attempt = firstRow<Record<string, unknown>>(attached.data) ?? attempt;

  return json({
    contribution,
    attempt,
    checkout: {
      reference: attempt.reference,
      authorizationUrl: attempt.authorization_url,
      accessCode: attempt.access_code,
    },
  });
});
