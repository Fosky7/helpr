import "react-native-url-polyfill/auto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { getSecureItem, removeSecureItem, setSecureItem } from "@/lib/device/secureStorage";

// The phone app uses the SAME backend as the website. Its address and public
// key are supplied when the app is built; nothing here may name another one.
const url = process.env.EXPO_PUBLIC_BACKEND_URL ?? "";
const key = process.env.EXPO_PUBLIC_BACKEND_KEY ?? "";

/** False when the website has no backend: the phone app has none either. */
export const hasBackend = url.length > 0 && key.length > 0;

/** The shared backend connection, or null when the website has no backend. */
export const backend: SupabaseClient | null = hasBackend
  ? createClient(url, key, {
      auth: {
        storage: { getItem: getSecureItem, setItem: setSecureItem, removeItem: removeSecureItem },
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
