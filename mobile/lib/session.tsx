import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { AppState } from "react-native";
import type { Session } from "@supabase/supabase-js";
import { backend, hasBackend, requireBackend } from "@/lib/backend";

interface SessionValue {
  session: Session | null;
  loading: boolean;
  /** False when the website has no backend, so there are no accounts. */
  accountsAvailable: boolean;
  signIn: (email: string, password: string) => Promise<string | null>;
  signUp: (email: string, password: string, firstName?: string) => Promise<string | null>;
  signOut: () => Promise<void>;
  /** Sends a real Supabase password-reset email for a server account. */
  resetPassword: (email: string) => Promise<string | null>;
  /** Sets a new password for the signed-in account after a recovery link. */
  updatePassword: (password: string) => Promise<string | null>;
}

const SessionContext = createContext<SessionValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(hasBackend);

  useEffect(() => {
    if (!backend) return;
    let active = true;
    backend.auth
      .getSession()
      .then(({ data }) => {
        if (!active) return;
        setSession(data.session);
      })
      .catch(() => {
        // An unreadable saved session behaves as "signed out"; the loader must
        // never stay stuck, otherwise the feed would never be requested.
        if (!active) return;
        setSession(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    const { data: listener } = backend.auth.onAuthStateChange((_event, next) => setSession(next));
    // Keep the session fresh only while the app is open.
    const appState = AppState.addEventListener("change", (state) => {
      if (state === "active") backend?.auth.startAutoRefresh();
      else backend?.auth.stopAutoRefresh();
    });
    return () => {
      active = false;
      listener.subscription.unsubscribe();
      appState.remove();
    };
  }, []);

  const value = useMemo<SessionValue>(() => ({
    session,
    loading,
    accountsAvailable: hasBackend,
    signIn: async (email, password) => {
      const { error } = await requireBackend().auth.signInWithPassword({ email: email.trim(), password });
      return error ? error.message : null;
    },
    signUp: async (email, password, firstName) => {
      const name = firstName?.trim();
      const { error } = await requireBackend().auth.signUp({
        email: email.trim(),
        password,
        options: name ? { data: { first_name: name, display_name: name } } : undefined,
      });
      return error ? error.message : null;
    },
    signOut: async () => {
      await requireBackend().auth.signOut();
    },
    resetPassword: async (email) => {
      // The reset link is only a convenience for returning to the app; the
      // session it carries is still verified by the backend.
      const redirectTo = (process.env.EXPO_PUBLIC_AUTH_REDIRECT_URL ?? "").trim();
      const { error } = await requireBackend().auth.resetPasswordForEmail(
        email.trim(),
        redirectTo.length > 0 ? { redirectTo } : undefined,
      );
      return error ? error.message : null;
    },
    updatePassword: async (password) => {
      const { error } = await requireBackend().auth.updateUser({ password });
      return error ? error.message : null;
    },
  }), [session, loading]);

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error("useSession must be used inside SessionProvider.");
  return value;
}
