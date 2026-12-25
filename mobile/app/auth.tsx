import { useEffect, useMemo, useState } from "react";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Pressable, StyleSheet, Text } from "react-native";
import { Button } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Notice";
import { Screen } from "@/components/ui/Screen";
import { TextField } from "@/components/ui/TextField";
import { resultFeedback, tapFeedback } from "@/lib/device/haptics";
import { useSession } from "@/lib/session";
import { spacing, usePalette } from "@/lib/theme";

type Mode = "sign_in" | "sign_up" | "forgot" | "new_password";

const MIN_PASSWORD = 6;
const DEFAULT_NEXT = "/(tabs)/account";

/** Only an in-app path may be used as the destination after signing in. */
function safeNext(value: string | string[] | undefined): string {
  const raw = Array.isArray(value) ? value[0] : value;
  if (!raw) return DEFAULT_NEXT;
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return DEFAULT_NEXT;
  return trimmed;
}

export default function AuthScreen() {
  const palette = usePalette();
  const router = useRouter();
  const params = useLocalSearchParams<{ next?: string; type?: string; mode?: string }>();
  const { session, accountsAvailable, signIn, signUp, resetPassword, updatePassword } = useSession();

  const next = useMemo(() => safeNext(params.next), [params.next]);
  const recovery = (Array.isArray(params.type) ? params.type[0] : params.type) === "recovery";
  const requested = Array.isArray(params.mode) ? params.mode[0] : params.mode;

  // The welcome front door hands off with the starting point already chosen:
  // ?mode=sign_up opens the create-account form, anything else signs in.
  const [mode, setMode] = useState<Mode>(
    recovery ? "new_password" : requested === "sign_up" ? "sign_up" : "sign_in",
  );
  const [firstName, setFirstName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState<"main" | null>(null);
  const [message, setMessage] = useState<{ text: string; tone: "info" | "error" } | null>(null);

  // A real backend session is the only thing that lets the app move on. A
  // recovery link already carries one, so it stays here to set a new password.
  useEffect(() => {
    if (mode === "new_password") return;
    if (session) router.replace(next as never);
  }, [session, mode, next, router]);

  function changeMode(target: Mode) {
    setMessage(null);
    setPassword("");
    setMode(target);
  }

  async function submitSignIn() {
    if (!email.trim() || password.length === 0) {
      setMessage({ text: "Enter your email and password.", tone: "error" });
      return;
    }
    setBusy("main");
    setMessage(null);
    const error = await signIn(email, password);
    setBusy(null);
    resultFeedback(!error);
    if (error) setMessage({ text: error, tone: "error" });
    else setPassword("");
  }

  async function submitSignUp() {
    if (!email.trim()) {
      setMessage({ text: "Enter your email address.", tone: "error" });
      return;
    }
    if (password.length < MIN_PASSWORD) {
      setMessage({ text: `Use a password of at least ${MIN_PASSWORD} characters.`, tone: "error" });
      return;
    }
    setBusy("main");
    setMessage(null);
    const error = await signUp(email, password, firstName);
    setBusy(null);
    resultFeedback(!error);
    if (error) {
      setMessage({ text: error, tone: "error" });
      return;
    }
    setPassword("");
    setMode("sign_in");
    setMessage({
      text: "Account created. If email confirmation is on, confirm it from your inbox, then sign in.",
      tone: "info",
    });
  }

  async function submitForgot() {
    if (!email.trim()) {
      setMessage({ text: "Enter the email address you signed up with.", tone: "error" });
      return;
    }
    setBusy("main");
    setMessage(null);
    const error = await resetPassword(email);
    setBusy(null);
    resultFeedback(!error);
    if (error) {
      setMessage({ text: error, tone: "error" });
      return;
    }
    setMode("sign_in");
    setMessage({
      text: "If that address has a Helpr account, a reset link is on its way. Open it on this phone to choose a new password.",
      tone: "info",
    });
  }

  async function submitNewPassword() {
    if (password.length < MIN_PASSWORD) {
      setMessage({ text: `Use a password of at least ${MIN_PASSWORD} characters.`, tone: "error" });
      return;
    }
    setBusy("main");
    setMessage(null);
    const error = await updatePassword(password);
    setBusy(null);
    resultFeedback(!error);
    if (error) setMessage({ text: error, tone: "error" });
    else {
      setPassword("");
      router.replace(next as never);
    }
  }

  return (
    <Screen>
      <Text accessibilityRole="header" style={[styles.title, { color: palette.text }]}>
        {mode === "sign_up" ? "Join Helpr" : mode === "new_password" ? "Choose a new password" : "Welcome to Helpr"}
      </Text>
      <Text style={[styles.tagline, { color: palette.muted }]}>
        A little help can clear a big bill.
      </Text>

      {!accountsAvailable ? (
        <Notice text="This app has no accounts yet. They appear here once this app is connected to a backend." />
      ) : (
        <>
          {mode === "sign_up" ? (
            <>
              <TextField
                label="First name"
                value={firstName}
                onChangeText={setFirstName}
                autoCapitalize="words"
                autoComplete="given-name"
                textContentType="givenName"
              />
              <TextField
                label="Email"
                value={email}
                onChangeText={setEmail}
                autoCapitalize="none"
                autoComplete="email"
                keyboardType="email-address"
                textContentType="emailAddress"
              />
              <TextField
                label="Password"
                value={password}
                onChangeText={setPassword}
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="new-password"
                textContentType="newPassword"
              />
              <Text style={[styles.hint, { color: palette.muted }]}>
                At least {MIN_PASSWORD} characters. Your password is only ever sent to the Helpr backend to sign you in.
              </Text>
            </>
          ) : null}

          {mode === "sign_in" ? (
            <>
              <TextField
                label="Email"
                value={email}
                onChangeText={setEmail}
                autoCapitalize="none"
                autoComplete="email"
                keyboardType="email-address"
                textContentType="emailAddress"
              />
              <TextField
                label="Password"
                value={password}
                onChangeText={setPassword}
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="password"
                textContentType="password"
              />
            </>
          ) : null}

          {mode === "forgot" ? (
            <>
              <Text style={[styles.body, { color: palette.muted }]}>
                Enter your email and we will send a link to set a new password.
              </Text>
              <TextField
                label="Email"
                value={email}
                onChangeText={setEmail}
                autoCapitalize="none"
                autoComplete="email"
                keyboardType="email-address"
                textContentType="emailAddress"
              />
            </>
          ) : null}

          {mode === "new_password" ? (
            <>
              <Text style={[styles.body, { color: palette.muted }]}>
                Your reset link signed you in. Set a new password to finish.
              </Text>
              <TextField
                label="New password"
                value={password}
                onChangeText={setPassword}
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="new-password"
                textContentType="newPassword"
              />
              <Text style={[styles.hint, { color: palette.muted }]}>
                At least {MIN_PASSWORD} characters.
              </Text>
            </>
          ) : null}

          {message ? <Notice text={message.text} tone={message.tone} /> : null}

          {mode === "sign_in" ? (
            <>
              <Button label="Sign in" busy={busy === "main"} disabled={busy !== null} onPress={() => void submitSignIn()} />
              <Pressable accessibilityRole="button" hitSlop={8} onPress={() => changeMode("sign_up")}>
                <Text style={[styles.link, { color: palette.primary }]}>Join Helpr</Text>
              </Pressable>
              <Pressable accessibilityRole="button" hitSlop={8} onPress={() => changeMode("forgot")}>
                <Text style={[styles.link, { color: palette.primary }]}>Forgot password</Text>
              </Pressable>
            </>
          ) : null}

          {mode === "sign_up" ? (
            <>
              <Button label="Create my account" busy={busy === "main"} disabled={busy !== null} onPress={() => void submitSignUp()} />
              <Pressable accessibilityRole="button" hitSlop={8} onPress={() => changeMode("sign_in")}>
                <Text style={[styles.link, { color: palette.primary }]}>Sign in instead</Text>
              </Pressable>
            </>
          ) : null}

          {mode === "forgot" ? (
            <>
              <Button label="Send reset link" busy={busy === "main"} disabled={busy !== null} onPress={() => void submitForgot()} />
              <Pressable accessibilityRole="button" hitSlop={8} onPress={() => changeMode("sign_in")}>
                <Text style={[styles.link, { color: palette.primary }]}>Back to sign in</Text>
              </Pressable>
            </>
          ) : null}

          {mode === "new_password" ? (
            <>
              <Button label="Save new password" busy={busy === "main"} disabled={busy !== null} onPress={() => void submitNewPassword()} />
            </>
          ) : null}
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  title: { fontSize: 28, fontWeight: "700" },
  tagline: { fontSize: 15, lineHeight: 21 },
  body: { fontSize: 15, lineHeight: 22 },
  hint: { fontSize: 13, lineHeight: 19 },
  link: { fontSize: 15, fontWeight: "600", paddingVertical: spacing.xs },
});
