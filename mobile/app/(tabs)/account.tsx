import { useEffect, useState } from "react";
import { useRouter } from "expo-router";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Button } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Notice";
import { Screen } from "@/components/ui/Screen";
import { CONNECTION_STATUS_LABEL, connectionStatusText } from "@/lib/backend";
import { APP_ROUTES, legalRoute } from "@/lib/links";
import { tapFeedback } from "@/lib/device/haptics";
import {
  accountRoleLabel,
  loadMyProfile,
  loadMyRoleChoice,
  type AccountRoleChoice,
  type MyProfile,
} from "@/lib/profile";
import { useSession } from "@/lib/session";
import { radius, spacing, usePalette } from "@/lib/theme";

function HubLink({ label, path }: { label: string; path: string }) {
  const palette = usePalette();
  const router = useRouter();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={8}
      onPress={() => {
        tapFeedback();
        router.push(path as never);
      }}
      style={({ pressed }) => [styles.linkRow, pressed && styles.pressed]}
    >
      <Text style={[styles.link, { color: palette.primary }]}>{label}</Text>
    </Pressable>
  );
}

export default function AccountScreen() {
  const palette = usePalette();
  const router = useRouter();
  const { session, loading, accountsAvailable, signOut } = useSession();
  const [busy, setBusy] = useState(false);
  const [profile, setProfile] = useState<MyProfile | null>(null);
  const [roleChoice, setRoleChoice] = useState<AccountRoleChoice | null>(null);

  // The stated role and the administrator flag both come from the server. The
  // role read is never trusted from local state, and a non-admin never learns
  // that admin screens exist.
  useEffect(() => {
    let active = true;
    if (!accountsAvailable || !session) {
      setProfile(null);
      setRoleChoice(null);
      return;
    }
    loadMyProfile()
      .then(({ profile: loaded }) => {
        if (active) setProfile(loaded);
      })
      .catch(() => {
        if (active) setProfile(null);
      });
    loadMyRoleChoice()
      .then(({ role }) => {
        if (active) setRoleChoice(role);
      })
      .catch(() => {
        if (active) setRoleChoice(null);
      });
    return () => {
      active = false;
    };
  }, [accountsAvailable, session]);

  const isAdmin = profile?.role === "admin" || profile?.role === "moderator";
  const displayName =
    profile?.displayName?.trim() ||
    profile?.firstName?.trim() ||
    session?.user.email ||
    "";
  const roleLabel =
    accountRoleLabel(roleChoice) ??
    (profile?.role ? profile.role.replace(/_/g, " ") : null);

  const exploreLinks = (
    <View style={styles.linkGroup}>
      <Text style={[styles.groupLabel, { color: palette.muted }]}>Explore</Text>
      <HubLink label="Donor leaderboard" path="/leaderboard" />
    </View>
  );

  const legalLinks = (
    <View style={styles.linkGroup}>
      <Text style={[styles.groupLabel, { color: palette.muted }]}>Legal</Text>
      <HubLink label="Terms of use" path={legalRoute("terms")} />
      <HubLink label="Privacy policy" path={legalRoute("privacy")} />
      <HubLink label="Cookies" path={legalRoute("cookies")} />
      <HubLink label="Disclaimer" path={legalRoute("disclaimer")} />
      <HubLink label="Refund policy" path={legalRoute("refunds")} />
      <HubLink label="Community guidelines" path={legalRoute("community")} />
    </View>
  );

  return (
    <Screen>
      <Text accessibilityRole="header" style={[styles.title, { color: palette.text }]}>Account</Text>
      <View style={[styles.statusCard, { backgroundColor: palette.surface, borderColor: palette.border }]}>
        <Text style={[styles.statusLabel, { color: palette.muted }]}>{CONNECTION_STATUS_LABEL}</Text>
        <Text style={[styles.statusValue, { color: palette.text }]}>{connectionStatusText()}</Text>
      </View>
      {loading ? (
        <Notice text="Checking your session…" />
      ) : session ? (
        <>
          <View style={[styles.identityCard, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            <Text accessibilityRole="header" style={[styles.name, { color: palette.text }]}>
              {displayName}
            </Text>
            {roleLabel ? (
              <Text style={[styles.role, { color: palette.muted }]}>{roleLabel}</Text>
            ) : null}
            <Text style={[styles.meta, { color: palette.muted }]}>{session.user.email}</Text>
            {isAdmin ? (
              <Text style={[styles.adminBadge, { color: palette.primary }]}>Administrator</Text>
            ) : null}
          </View>

          <View style={styles.linkGroup}>
            <Text style={[styles.groupLabel, { color: palette.muted }]}>Your account</Text>
            <HubLink label="Settings" path="/settings" />
            <HubLink label="Notifications" path="/notifications" />
            <HubLink label="Identity check" path="/verify" />
            {isAdmin ? (
              <HubLink label="Review queue and settlements" path={APP_ROUTES.settlements} />
            ) : null}
          </View>

          {exploreLinks}
          {legalLinks}

          <Button
            label="Sign out"
            variant="secondary"
            busy={busy}
            disabled={busy}
            onPress={async () => { setBusy(true); await signOut(); setBusy(false); }}
          />
        </>
      ) : (
        <>
          <Text style={[styles.body, { color: palette.muted }]}>
            Sign in or create an account to support bills, follow your contributions and submit a request of your own.
          </Text>
          <Button label="Sign in or create account" onPress={() => router.push("/auth")} />
          {exploreLinks}
          {legalLinks}
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  title: { fontSize: 28, fontWeight: "700" },
  body: { fontSize: 16, lineHeight: 23 },
  statusCard: {
    borderWidth: 1,
    borderRadius: radius.md,
    padding: spacing.sm,
    gap: 2,
  },
  statusLabel: { fontSize: 12, fontWeight: "700", letterSpacing: 0.4, textTransform: "uppercase" },
  statusValue: { fontSize: 14, lineHeight: 20 },
  identityCard: {
    borderWidth: 1,
    borderRadius: radius.lg,
    padding: spacing.md,
    gap: spacing.xs,
  },
  name: { fontSize: 20, fontWeight: "700" },
  role: { fontSize: 14, fontWeight: "600", textTransform: "capitalize" },
  meta: { fontSize: 14, lineHeight: 20 },
  adminBadge: { fontSize: 13, fontWeight: "700", letterSpacing: 0.4, textTransform: "uppercase" },
  linkGroup: { gap: spacing.xs, paddingTop: spacing.sm },
  groupLabel: { fontSize: 12, fontWeight: "700", letterSpacing: 0.4, textTransform: "uppercase" },
  linkRow: { paddingVertical: spacing.xs },
  link: { fontSize: 15, fontWeight: "600" },
  pressed: { opacity: 0.7 },
});
