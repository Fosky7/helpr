import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { AppState } from "react-native";
import type { Session } from "@supabase/supabase-js";
import { backend, isAppConnected, requireBackend } from "@/lib/backend";
import { APP_ROUTES } from "@/lib/links";
import { isAdminRole, loadMyRole } from "@/lib/profile";

/**
 * The one gated navigation rule for account-only screens: a signed-in person
 * goes straight to the screen, a signed-out visitor goes to sign in first.
 * Screens use this instead of deciding on their own or bouncing through an
 * alias route, so one tap always lands on the right destination.
 */
export function gatedRoute(target: string, session: Session | null): string {
  return session ? target : APP_ROUTES.auth;
}

interface SessionValue {
  session: Session | null;
  loading: boolean;
  /** False when the website has no backend, so there are no accounts. */
  accountsAvailable: boolean;
  /** The stored role on the signed-in account's profile, read from the backend. */
  role: string | null;
  /** True only when the stored profile role is administrator. */
  isAdmin: boolean;
  /** True while the stored role is being read for the current session. */
  roleLoading: boolean;
  signIn: (email: string, password: string) => Promise<string | null>;
  signUp: (
    email: string,
    password: string,
    firstName?: string,
    requestedRole?: "donor" | "requester",
  ) => Promise<string | null>;
  signOut: () => Promise<void>;
  /** Sends a real Supabase password-reset email for a server account. */
  resetPassword: (email: string) => Promise<string | null>;
  /** Sets a new password for the signed-in account after a recovery link. */
  updatePassword: (password: string) => Promise<string | null>;
}

const SessionContext = createContext<SessionValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  // One shared connection answer for the whole provider, read once so every
  // screen in the tree agrees with the shared backend client.
  const [connected] = useState(() => isAppConnected());
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(connected);
  const [role, setRole] = useState<string | null>(null);
  const [roleLoading, setRoleLoading] = useState(false);

  useEffect(() => {
    if (!backend) {
      // No shared client at all: the loader must settle immediately as signed
      // out, otherwise every gated screen would spin forever.
      setLoading(false);
      return;
    }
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

  const userId = session?.user?.id ?? null;

  // Read the stored profile role for whoever is signed in, so admin screens
  // and links follow the database role rather than anything cached locally.
  useEffect(() => {
    let active = true;
    if (!userId) {
      setRole(null);
      setRoleLoading(false);
      return;
    }
    setRoleLoading(true);
    loadMyRole()
      .then(({ role: next }) => {
        if (!active) return;
        setRole(next);
      })
      .catch(() => {
        if (!active) return;
        setRole(null);
      })
      .finally(() => {
        if (active) setRoleLoading(false);
      });
    return () => {
      active = false;
    };
  }, [userId]);

  const value = useMemo<SessionValue>(() => ({
    session,
    loading,
    accountsAvailable: connected,
    role,
    isAdmin: isAdminRole(role),
    roleLoading,
    signIn: async (email, password) => {
      const { error } = await requireBackend().auth.signInWithPassword({ email: email.trim(), password });
      return error ? error.message : null;
    },
    signUp: async (email, password, firstName, requestedRole) => {
      const name = firstName?.trim();
      const data: Record<string, string> = {};
      if (name) {
        data.first_name = name;
        data.display_name = name;
      }
      if (requestedRole) data.requested_role = requestedRole;
      const { error } = await requireBackend().auth.signUp({
        email: email.trim(),
        password,
        options: Object.keys(data).length > 0 ? { data } : undefined,
      });
      return error ? error.message : null;
    },
    signOut: async () => {
      setRole(null);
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
  }), [connected, session, loading, role, roleLoading]);

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error("useSession must be used inside SessionProvider.");
  return value;
}
