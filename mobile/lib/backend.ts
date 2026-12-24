import "react-native-url-polyfill/auto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { getSecureItem, removeSecureItem, setSecureItem } from "@/lib/device/secureStorage";

// The phone app uses the SAME backend as the website. Its address and public
// key are supplied when the app is built; nothing here may name another one.
const url = process.env.EXPO_PUBLIC_BACKEND_URL ?? "";
const key = process.env.EXPO_PUBLIC_BACKEND_KEY ?? "";

/** False when the website has no backend: the phone app has none either. */
export const hasBackend = url.length > 0 && key.length > 0;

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

/** The shared backend connection, or null when the website has no backend. */
export const backend: SupabaseClient | null = hasBackend
  ? createClient(url, key, {
      auth: {
        storage: safeStorage,
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: false,
      },
    })
  : null;

/** The shared backend connection; throws a readable error when there is none. */
export function requireBackend(): SupabaseClient {
  if (!backend) throw new Error("This app has no backend yet. Connect one in this project's backend settings and build the app again.");
  return backend;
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
