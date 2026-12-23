import { useState } from "react";
import { StyleSheet, Text } from "react-native";
import { Button } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Notice";
import { Screen } from "@/components/ui/Screen";
import { TextField } from "@/components/ui/TextField";
import { resultFeedback } from "@/lib/device/haptics";
import { useSession } from "@/lib/session";
import { usePalette } from "@/lib/theme";

export default function AccountScreen() {
  const palette = usePalette();
  const { session, loading, accountsAvailable, signIn, signUp, signOut } = useSession();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState<"in" | "up" | "out" | null>(null);
  const [message, setMessage] = useState<{ text: string; tone: "info" | "error" } | null>(null);

  const submit = async (kind: "in" | "up") => {
    if (!email.trim() || password.length < 6) {
      setMessage({ text: "Enter your email and a password of at least 6 characters.", tone: "error" });
      return;
    }
    setBusy(kind);
    setMessage(null);
    const error = kind === "in" ? await signIn(email, password) : await signUp(email, password);
    setBusy(null);
    resultFeedback(!error);
    if (error) setMessage({ text: error, tone: "error" });
    else if (kind === "up") setMessage({ text: "Account created. If email confirmation is on, confirm it from your inbox, then sign in.", tone: "info" });
    if (!error) setPassword("");
  };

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
          <Button label="Sign out" variant="secondary" busy={busy === "out"} onPress={async () => { setBusy("out"); await signOut(); setBusy(null); }} />
        </>
      ) : (
        <>
          <Text style={[styles.body, { color: palette.muted }]}>Sign in, or create an account.</Text>
          <TextField label="Email" value={email} onChangeText={setEmail} autoCapitalize="none" autoComplete="email" keyboardType="email-address" textContentType="emailAddress" />
          <TextField label="Password" value={password} onChangeText={setPassword} secureTextEntry autoComplete="password" textContentType="password" />
          {message ? <Notice text={message.text} tone={message.tone} /> : null}
          <Button label="Sign in" busy={busy === "in"} disabled={busy !== null} onPress={() => void submit("in")} />
          <Button label="Create account" variant="secondary" busy={busy === "up"} disabled={busy !== null} onPress={() => void submit("up")} />
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  title: { fontSize: 28, fontWeight: "700" },
  body: { fontSize: 16, lineHeight: 23 },
});
