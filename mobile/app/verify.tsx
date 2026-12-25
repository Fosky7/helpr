import { useCallback, useEffect, useState } from "react";
import { useFocusEffect, useRouter } from "expo-router";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Notice } from "@/components/ui/Notice";
import { OfflineBanner } from "@/components/ui/OfflineBanner";
import { Screen } from "@/components/ui/Screen";
import { TextField } from "@/components/ui/TextField";
import { choosePhoto, takePhoto } from "@/lib/device/camera";
import { resultFeedback, tapFeedback } from "@/lib/device/haptics";
import {
  loadMyVerification,
  submitIdentityVerification,
  uploadIdentityDocument,
  verificationStatusLabel,
  type IdentityDocumentType,
  type MyVerification,
  type VerificationDocumentKind,
} from "@/lib/profile";
import { useSession } from "@/lib/session";
import { radius, spacing, usePalette } from "@/lib/theme";

const ID_TYPES: { value: IdentityDocumentType; label: string }[] = [
  { value: "nin", label: "National ID (NIN)" },
  { value: "bvn", label: "Bank Verification Number" },
  { value: "passport", label: "International passport" },
  { value: "drivers_license", label: "Driver's licence" },
];

const DOCUMENTS: { kind: VerificationDocumentKind; label: string; hint: string }[] = [
  { kind: "id_front", label: "ID document", hint: "A clear photo of the ID you are using." },
  { kind: "selfie", label: "Selfie with ID", hint: "Your face and the ID together, in good light." },
  { kind: "proof_of_address", label: "Proof of address", hint: "A recent utility bill or bank statement." },
];

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function shortDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getDate()} ${MONTHS[date.getMonth()]} ${date.getFullYear()}`;
}

function documentLabel(kind: VerificationDocumentKind): string {
  return DOCUMENTS.find((entry) => entry.kind === kind)?.label ?? "Document";
}

export default function VerifyScreen() {
  const palette = usePalette();
  const router = useRouter();
  const { session, accountsAvailable } = useSession();

  const [verification, setVerification] = useState<MyVerification | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [idType, setIdType] = useState<IdentityDocumentType>("nin");
  const [idLast4, setIdLast4] = useState("");
  const [legalName, setLegalName] = useState("");
  const [busy, setBusy] = useState<"submit" | "upload" | null>(null);
  const [notice, setNotice] = useState<{ text: string; tone: "info" | "error" } | null>(null);

  const load = useCallback(async () => {
    const result = await loadMyVerification();
    setVerification(result.verification);
    setError(result.error);
    setLoading(false);
  }, []);

  useEffect(() => {
    if (!session) {
      setVerification(null);
      setError(null);
      setLoading(false);
      return;
    }
    setLoading(true);
  }, [session]);

  // Reload from the database whenever the screen comes back into view, so a
  // submitted check (and its attached documents) is read back rather than
  // trusted from local state.
  useFocusEffect(
    useCallback(() => {
      if (!session) return;
      void load();
    }, [session, load]),
  );

  async function attach(kind: VerificationDocumentKind, source: "camera" | "library") {
    setNotice(null);
    const photo = source === "camera" ? await takePhoto() : await choosePhoto();
    if (!photo.ok) {
      if (photo.reason === "denied") {
        setNotice({
          text: "Helpr needs permission to use the camera or your photos before a document can be attached.",
          tone: "error",
        });
      }
      return;
    }
    setBusy("upload");
    const upload = await uploadIdentityDocument({
      kind,
      localUri: photo.uri,
      mimeType: photo.mimeType ?? "image/jpeg",
      sizeBytes: null,
    });
    setBusy(null);
    resultFeedback(!upload.error);
    if (upload.error) {
      setNotice({ text: upload.error, tone: "error" });
      return;
    }
    setNotice({ text: "Document attached. It stays private to the review team.", tone: "info" });
    await load();
  }

  async function submit() {
    const trimmed = idLast4.trim();
    if (!/^[A-Za-z0-9]{4}$/.test(trimmed)) {
      setNotice({ text: "Enter the last four characters of the document number only.", tone: "error" });
      return;
    }
    setBusy("submit");
    setNotice(null);
    const result = await submitIdentityVerification({ idType, idLast4: trimmed, legalName });
    setBusy(null);
    resultFeedback(!result.error);
    if (result.error) {
      setNotice({ text: result.error, tone: "error" });
      return;
    }
    setVerification(result.verification);
    setIdLast4("");
    setLegalName("");
    setNotice({
      text: "Your identity check is submitted. The review team will look at it and tell you the outcome.",
      tone: "info",
    });
    // Read the saved record back so the screen proves it was persisted.
    await load();
  }

  const status = verification?.status ?? "not_started";
  const canSubmit = status === "not_started" || status === "rejected" || status === "expired";
  const documents = verification?.documents ?? [];

  return (
    <Screen>
      <Text accessibilityRole="header" style={[styles.title, { color: palette.text }]}>
        Identity check
      </Text>
      <Text style={[styles.intro, { color: palette.muted }]}>
        Verification keeps Helpr honest for everyone. Your documents are private and only the review team sees them.
      </Text>

      <OfflineBanner label="You are offline. Your identity check will load once you reconnect." />

      {!accountsAvailable ? (
        <Notice text="This app has no accounts yet. Verification appears here once this app is connected to a backend." />
      ) : !session ? (
        <EmptyState
          icon="shield-checkmark-outline"
          title="Sign in to verify your identity"
          message="Identity checks belong to a Helpr account, so sign in first and then come back here."
          actionLabel="Sign in or create account"
          onAction={() => router.push("/auth")}
        />
      ) : loading ? (
        <Notice text="Loading your identity check…" />
      ) : error ? (
        <>
          <Notice text={error} tone="error" />
          <Button
            label="Try again"
            variant="secondary"
            onPress={() => {
              setError(null);
              setLoading(true);
              void load();
            }}
          />
        </>
      ) : (
        <>
          <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            <Text style={[styles.cardLabel, { color: palette.muted }]}>Current status</Text>
            <Text style={[styles.statusText, { color: palette.text }]}>{verificationStatusLabel(status)}</Text>
            {verification?.submittedAt ? (
              <Text style={[styles.meta, { color: palette.muted }]}>
                Submitted {shortDate(verification.submittedAt)}
              </Text>
            ) : null}
            {verification?.reviewedAt ? (
              <Text style={[styles.meta, { color: palette.muted }]}>
                Reviewed {shortDate(verification.reviewedAt)}
              </Text>
            ) : null}
            {verification?.decisionNote ? (
              <Text style={[styles.meta, { color: palette.text }]}>{verification.decisionNote}</Text>
            ) : null}
          </View>

          {status === "verified" ? (
            <Notice text="Your identity is verified. Thank you — this helps keep Helpr trustworthy." />
          ) : null}
          {status === "submitted" || status === "under_review" ? (
            <Notice text="Your check is with the review team. You can attach another document below if you need to." />
          ) : null}

          {notice ? <Notice text={notice.text} tone={notice.tone} /> : null}

          <Text style={[styles.sectionTitle, { color: palette.text }]}>Documents</Text>
          {documents.length === 0 ? (
            <Text style={[styles.body, { color: palette.muted }]}>
              No documents attached yet. Add a photo of your ID before you submit.
            </Text>
          ) : (
            <View style={styles.list}>
              {documents.map((doc) => (
                <View
                  key={doc.id}
                  style={[styles.row, { backgroundColor: palette.surface, borderColor: palette.border }]}
                >
                  <Text style={[styles.rowTitle, { color: palette.text }]}>{documentLabel(doc.kind)}</Text>
                  <Text style={[styles.meta, { color: palette.muted }]}>{shortDate(doc.createdAt)}</Text>
                </View>
              ))}
            </View>
          )}

          {DOCUMENTS.map((entry) => (
            <View key={entry.kind} style={styles.attachBlock}>
              <Text style={[styles.rowTitle, { color: palette.text }]}>{entry.label}</Text>
              <Text style={[styles.hint, { color: palette.muted }]}>{entry.hint}</Text>
              <View style={styles.attachRow}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Take a photo for ${entry.label}`}
                  accessibilityState={{ disabled: busy !== null, busy: busy === "upload" }}
                  disabled={busy !== null}
                  onPress={() => {
                    tapFeedback();
                    void attach(entry.kind, "camera");
                  }}
                  style={({ pressed }) => [
                    styles.chip,
                    { borderColor: palette.border, backgroundColor: palette.surface },
                    (pressed || busy !== null) && styles.dimmed,
                  ]}
                >
                  <Text style={[styles.chipText, { color: palette.primary }]}>Take photo</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Choose a photo for ${entry.label}`}
                  accessibilityState={{ disabled: busy !== null }}
                  disabled={busy !== null}
                  onPress={() => {
                    tapFeedback();
                    void attach(entry.kind, "library");
                  }}
                  style={({ pressed }) => [
                    styles.chip,
                    { borderColor: palette.border, backgroundColor: palette.surface },
                    (pressed || busy !== null) && styles.dimmed,
                  ]}
                >
                  <Text style={[styles.chipText, { color: palette.primary }]}>Choose photo</Text>
                </Pressable>
              </View>
            </View>
          ))}

          {canSubmit ? (
            <>
              <Text style={[styles.sectionTitle, { color: palette.text }]}>Your details</Text>
              <Text style={[styles.body, { color: palette.muted }]}>Which document are you using?</Text>
              <View style={styles.typeList}>
                {ID_TYPES.map((option) => {
                  const selected = option.value === idType;
                  return (
                    <Pressable
                      key={option.value}
                      accessibilityRole="button"
                      accessibilityLabel={option.label}
                      accessibilityState={{ selected }}
                      onPress={() => {
                        tapFeedback();
                        setIdType(option.value);
                      }}
                      style={[
                        styles.typeChip,
                        {
                          borderColor: selected ? palette.primary : palette.border,
                          backgroundColor: selected ? palette.sage : palette.surface,
                        },
                      ]}
                    >
                      <Text style={[styles.chipText, { color: selected ? palette.primary : palette.text }]}>
                        {option.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <TextField
                label="Last 4 characters of the document number"
                value={idLast4}
                onChangeText={setIdLast4}
                autoCapitalize="characters"
                autoCorrect={false}
                maxLength={4}
              />
              <Text style={[styles.hint, { color: palette.muted }]}>
                Never type the full number here. Helpr only keeps the last four characters.
              </Text>

              <TextField
                label="Full legal name (optional)"
                value={legalName}
                onChangeText={setLegalName}
                autoCapitalize="words"
              />

              <Button
                label="Submit for review"
                busy={busy === "submit"}
                disabled={busy !== null}
                onPress={() => void submit()}
              />
            </>
          ) : null}
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  title: { fontSize: 28, fontWeight: "700" },
  intro: { fontSize: 15, lineHeight: 22 },
  sectionTitle: { fontSize: 18, fontWeight: "700", marginTop: spacing.sm },
  card: { borderWidth: 1, borderRadius: radius.lg, padding: spacing.md, gap: spacing.xs },
  cardLabel: { fontSize: 13, fontWeight: "600", letterSpacing: 0.4 },
  statusText: { fontSize: 18, fontWeight: "700" },
  meta: { fontSize: 14, lineHeight: 20 },
  body: { fontSize: 15, lineHeight: 22 },
  hint: { fontSize: 13, lineHeight: 19 },
  list: { gap: spacing.sm },
  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderWidth: 1,
    borderRadius: radius.md,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
  },
  rowTitle: { fontSize: 15, fontWeight: "600" },
  attachBlock: { gap: spacing.xs },
  attachRow: { flexDirection: "row", gap: spacing.sm, flexWrap: "wrap" },
  chip: {
    minHeight: 40,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  typeList: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  typeChip: {
    minHeight: 40,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  chipText: { fontSize: 14, fontWeight: "600" },
  dimmed: { opacity: 0.6 },
});
