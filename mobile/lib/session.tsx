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
  signUp: (email: string, password: string) => Promise<string | null>;
  signOut: () => Promise<void>;
}

const SessionContext = createContext<SessionValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(hasBackend);

  useEffect(() => {
    if (!backend) return;
    let active = true;
    backend.auth.getSession().then(({ data }) => {
      if (!active) return;
      setSession(data.session);
      setLoading(false);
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
    signUp: async (email, password) => {
      const { error } = await requireBackend().auth.signUp({ email: email.trim(), password });
      return error ? error.message : null;
    },
    signOut: async () => {
      await requireBackend().auth.signOut();
    },
  }), [session, loading]);

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error("useSession must be used inside SessionProvider.");
  return value;
}
