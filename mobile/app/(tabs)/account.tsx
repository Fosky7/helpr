import { useState } from "react";
import { useRouter } from "expo-router";
import { StyleSheet, Text } from "react-native";
import { Button } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Notice";
import { Screen } from "@/components/ui/Screen";
import { useSession } from "@/lib/session";
import { usePalette } from "@/lib/theme";

export default function AccountScreen() {
  const palette = usePalette();
  const router = useRouter();
  const { session, loading, accountsAvailable, signOut } = useSession();
  const [busy, setBusy] = useState(false);

  return (
    <Screen>
      <Text accessibilityRole="header" style={[styles.title, { color: palette.text }]}>Account</Text>
      {!accountsAvailable ? (
        <Notice text="This app has no accounts yet. They appear here once this app is connected to a backend." />
      ) : loading ? (
        <Notice text="Checking your session…" />
      ) : session ? (
        <>
          <Text style={[styles.body, { color: palette.text }]}>Signed in as {session.user.email}</Text>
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
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  title: { fontSize: 28, fontWeight: "700" },
  body: { fontSize: 16, lineHeight: 23 },
});
