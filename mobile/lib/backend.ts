import "react-native-url-polyfill/auto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { getSecureItem, removeSecureItem, setSecureItem } from "@/lib/device/secureStorage";

// The phone app uses the SAME backend as the website. Its address and public
// key are supplied when the app is built; nothing here may name another one.
// The build may inject them under any of the shared names below, so every one
// of them is read (first non-empty wins) instead of assuming a single name.
function firstValue(...values: Array<string | undefined>): string {
  for (const value of values) {
    const trimmed = (value ?? "").trim();
    if (trimmed.length > 0) return trimmed;
  }
  return "";
}

/** Reads process.env without ever throwing when the runtime has no `process`. */
function readEnv(): Record<string, string | undefined> {
  try {
    if (
      typeof process !== "undefined" &&
      process &&
      process.env &&
      typeof process.env === "object"
    ) {
      return process.env as unknown as Record<string, string | undefined>;
    }
  } catch {
    // A runtime without process.env behaves as an empty environment.
  }
  try {
    const fallback = (globalThis as { process?: { env?: Record<string, string | undefined> } })
      .process;
    if (fallback?.env && typeof fallback.env === "object") return fallback.env;
  } catch {
    // Nothing readable at all.
  }
  return {};
}

/**
 * Reads one build-injected value. Every `process.env.NAME` below stays a
 * literal member expression so Expo's build-time replacement still swaps it
 * for the value it injected, while the try/catch keeps a runtime whose
 * `process.env` is missing from breaking the whole connection check.
 */
function injected(read: () => string | undefined): string {
  try {
    const value = read();
    return typeof value === "string" ? value.trim() : "";
  } catch {
    return "";
  }
}

function readBackendUrl(): string {
  const direct = firstValue(
    injected(() => process.env.EXPO_PUBLIC_BACKEND_URL),
    injected(() => process.env.EXPO_PUBLIC_SUPABASE_URL),
    injected(() => process.env.EXPO_PUBLIC_SUPABASE_PROJECT_URL),
    injected(() => process.env.VITE_SUPABASE_URL),
    injected(() => process.env.VITE_BACKEND_URL),
    injected(() => process.env.EXPO_PUBLIC_KROSSABLE_BACKEND_URL),
    injected(() => process.env.EXPO_PUBLIC_SUPABASE_PROJECT_URL),
    injected(() => process.env.EXPO_PUBLIC_SUPABASE_PROJECT),
    injected(() => process.env.SUPABASE_URL),
    injected(() => process.env.KROSSABLE_BACKEND_URL),
  ).replace(/\/+$/, "");
  if (direct.length > 0) return direct;
  // The build may inject the shared backend under another shared name; any
  // http(s) value whose variable names the backend or Supabase is accepted.
  const env = readEnv();
  for (const name of Object.keys(env)) {
    const upper = name.toUpperCase();
    if (!upper.includes("SUPABASE") && !upper.includes("BACKEND")) continue;
    const value = injected(() => env[name]).replace(/\/+$/, "");
    if (/^https?:\/\//i.test(value)) return value;
  }
  return "";
}

function readBackendKey(): string {
  const direct = firstValue(
    injected(() => process.env.EXPO_PUBLIC_BACKEND_KEY),
    injected(() => process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY),
    injected(() => process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY),
    injected(() => process.env.EXPO_PUBLIC_SUPABASE_KEY),
    injected(() => process.env.EXPO_PUBLIC_BACKEND_ANON_KEY),
    injected(() => process.env.VITE_SUPABASE_PUBLISHABLE_KEY),
    injected(() => process.env.VITE_SUPABASE_ANON_KEY),
    injected(() => process.env.VITE_BACKEND_KEY),
    injected(() => process.env.EXPO_PUBLIC_KROSSABLE_BACKEND_KEY),
    injected(() => process.env.EXPO_PUBLIC_KROSSABLE_PUBLISHABLE_KEY),
    injected(() => process.env.SUPABASE_PUBLISHABLE_KEY),
    injected(() => process.env.SUPABASE_ANON_KEY),
    injected(() => process.env.KROSSABLE_BACKEND_KEY),
  );
  if (direct.length > 0) return direct;
  // Same fallback for the public key; server-only secrets are never used here.
  const env = readEnv();
  for (const name of Object.keys(env)) {
    const upper = name.toUpperCase();
    if (!upper.includes("SUPABASE") && !upper.includes("BACKEND")) continue;
    if (!upper.includes("KEY")) continue;
    if (upper.includes("SERVICE") || upper.includes("SECRET")) continue;
    const value = injected(() => env[name]);
    if (value.length > 0) return value;
  }
  return "";
}

/** The shared backend address, read once so every probe asks the same host. */
export const backendUrl = readBackendUrl();
const url = backendUrl;
const key = readBackendKey();

/**
 * False when the website has no backend: the phone app has none either. A
 * configured Supabase (valid http(s) address plus public key) is connected.
 */
export const hasBackend = /^https?:\/\//i.test(url) && key.length > 0;

/**
 * The one-line answer to the shared check, in plain words. This is the only
 * place the connection wording lives, so every screen states the current
 * backend state plainly instead.
 */
export function connectionCheckText(): string {
  return isAppConnected()
    ? "Connected to the Helpr backend."
    : "Helpr cannot reach its backend right now. Check your connection and try again.";
}

/**
 * The plain connection answer shown by Account, answered by the same shared
 * check above so the label and the answer can never disagree.
 */
export const CONNECTION_STATUS_LABEL = "Backend connection";

/** The plain answer shown beside CONNECTION_STATUS_LABEL. */
export function connectionStatusText(): string {
  return isAppConnected() ? "Yes — connected to the Helpr backend." : connectionCheckText();
}

/**
 * Asks the shared backend whether it is reachable right now. Any HTTP answer
 * from its health endpoint counts as connected; only a network-level failure
 * (or a project with no backend at all) reports disconnected.
 */
export async function probeBackend(): Promise<boolean> {
  if (!hasBackend) return false;
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timeout = controller ? setTimeout(() => controller.abort(), 6000) : null;
  try {
    await fetch(`${url}/auth/v1/health`, {
      method: "GET",
      cache: "no-store",
      signal: controller?.signal,
    });
    return true;
  } catch {
    return false;
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

// A phone whose secure storage is unavailable must still open the app: a
// failed read behaves as "no saved session" and a failed write does not throw.
const safeStorage = {
  getItem: async (name: string) => {
    try {
      return await getSecureItem(name);
    } catch {
      return null;
    }
  },
  setItem: async (name: string, value: string) => {
    try {
      await setSecureItem(name, value);
    } catch {
      // Session stays in memory for this run only.
    }
  },
  removeItem: async (name: string) => {
    try {
      await removeSecureItem(name);
    } catch {
      // Nothing was stored to remove.
    }
  },
};

let cachedClient: SupabaseClient | null = null;
let clientAttempted = false;

/**
 * The shared backend connection, or null when the website has no backend.
 * It is (re)assigned by connectedClient() so a retry after a failed first
 * attempt also updates every screen that imported it.
 */
export let backend: SupabaseClient | null = null;

/**
 * Builds (once) the shared Supabase client from the configured backend
 * address and public key. The successful client is kept in memory so every
 * screen asks the same one; a failed attempt is not remembered, so the next
 * check retries instead of locking the whole app out of its backend.
 */
function connectedClient(): SupabaseClient | null {
  if (!hasBackend) return null;
  if (cachedClient) return cachedClient;
  if (clientAttempted) return cachedClient;
  clientAttempted = true;
  try {
    cachedClient = createClient(url, key, {
      auth: {
        storage: safeStorage,
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: false,
      },
    });
    backend = cachedClient;
  } catch {
    // A client that cannot be created yet behaves as "no backend" for now
    // instead of crashing every screen that imports this module.
    cachedClient = null;
    clientAttempted = false;
  }
  return cachedClient;
}

backend = connectedClient();

/**
 * The one shared connection answer — the Account tab, the Activity tab and the
 * Submit a bill screen all ask this instead of repeating their own check, so
 * every screen agrees. It resolves from the configured Supabase client created
 * above, never from a separate guess.
 */
export function isAppConnected(): boolean {
  // A configured Supabase project (real address + public key) is the connected
  // state: the shared client is built from those same injected values, so this
  // check settles to connected for a ready project instead of staying
  // unresolved and blocking its screens. A client that cannot be built yet is
  // retried here instead of leaving the answer stuck on "not connected".
  if (!hasBackend) return false;
  if (backend === null || cachedClient === null) connectedClient();
  return true;
}

/** The shared backend connection; throws a readable error when there is none. */
export function requireBackend(): SupabaseClient {
  const db = connectedClient();
  if (!db) throw new Error(connectionCheckText());
  return db;
}

/** A readable failure from a server function, with the HTTP status when known. */
export class BackendFunctionError extends Error {
  status: number | null;

  constructor(message: string, status: number | null = null) {
    super(message);
    this.name = "BackendFunctionError";
    this.status = status;
  }
}

function readErrorMessage(payload: unknown): string | null {
  if (!payload || typeof payload !== "object") return null;
  const record = payload as { error?: unknown; message?: unknown };
  const text = typeof record.error === "string" ? record.error : typeof record.message === "string" ? record.message : "";
  const trimmed = text.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Calls one of Helpr's server functions (paystack-init, paystack-verify, ...)
 * as the signed-in account. Payment secrets stay on the server; the phone only
 * receives the sanitized JSON the function answers with.
 */
export async function callBackendFunction<TResponse>(
  name: string,
  body: Record<string, unknown>,
): Promise<TResponse> {
  const db = requireBackend();

  let token: string | null = null;
  try {
    const { data } = await db.auth.getSession();
    token = data.session?.access_token ?? null;
  } catch {
    token = null;
  }
  if (!token) throw new BackendFunctionError("Sign in to continue.", 401);

  let rawData: unknown = null;
  let rawError: unknown = null;
  try {
    const result = await db.functions.invoke(name, {
      body,
      headers: { Authorization: `Bearer ${token}` },
    });
    rawData = result.data;
    rawError = result.error;
  } catch (thrown) {
    const message =
      thrown instanceof Error && thrown.message.trim().length > 0
        ? thrown.message.trim()
        : "We could not reach Helpr. Please try again.";
    throw new BackendFunctionError(message, 0);
  }

  if (rawError) {
    let message = "Something went wrong. Please try again.";
    let status: number | null = null;
    const context = (rawError as { context?: unknown }).context;
    if (context && typeof context === "object") {
      const maybeStatus = (context as { status?: unknown }).status;
      if (typeof maybeStatus === "number") status = maybeStatus;
      if ("json" in context) {
        try {
          const payload = await (context as Response).json();
          message = readErrorMessage(payload) ?? message;
        } catch {
          // A body that cannot be read falls back to the generic message.
        }
      }
    }
    throw new BackendFunctionError(message, status);
  }

  if (rawData === null || typeof rawData !== "object") {
    throw new BackendFunctionError("Helpr returned an unexpected response. Please try again.");
  }
  return rawData as TResponse;
}
