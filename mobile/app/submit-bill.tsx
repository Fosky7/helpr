import { useState } from "react";
import { Redirect, useRouter } from "expo-router";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Button } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Notice";
import { OfflineBanner } from "@/components/ui/OfflineBanner";
import { Screen } from "@/components/ui/Screen";
import { TextField } from "@/components/ui/TextField";
import {
  EvidencePicker,
  evidenceToSubmitFile,
  type EvidencePhoto,
} from "@/components/bills/EvidencePicker";
import { tapFeedback } from "@/lib/device/haptics";
import {
  BILL_CATEGORIES,
  CATEGORY_ICONS,
  CATEGORY_LABELS,
  type BillCategory,
} from "@/lib/discover";
import { APP_ROUTES, billDetailRoute } from "@/lib/links";
import { parseNairaToKobo } from "@/lib/money";
import { submitBillRequest } from "@/lib/requests";
import { useSession } from "@/lib/session";
import { radius, spacing, type as typeScale, usePalette } from "@/lib/theme";

interface FormErrors {
  issuer?: string;
  amount?: string;
  explanation?: string;
  dueDate?: string;
  proof?: string;
}

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Submit a bill: a signed-in person describes the bill, attaches proof and
 * sends it for review. Nothing is saved until every required detail is present,
 * and the bytes only leave the phone when they tap submit.
 */
export default function SubmitBillScreen() {
  const palette = usePalette();
  const router = useRouter();
  const { session, loading } = useSession();

  const [category, setCategory] = useState<BillCategory>("electricity");
  const [issuerName, setIssuerName] = useState("");
  const [amountText, setAmountText] = useState("");
  const [explanation, setExplanation] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [billReference, setBillReference] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [photos, setPhotos] = useState<EvidencePhoto[]>([]);

  const [errors, setErrors] = useState<FormErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // While the saved session is still being read, show the form's own frame and
  // its submitting state only as a brief note — never a placeholder screen — so
  // a signed-in person never sees an empty page in place of the bill form.
  if (loading) {
    return (
      <Screen title="Submit a bill" back>
        <OfflineBanner label="You are offline. The form still works, but sending your bill needs a connection." />
        <View testID="submit-bill-loading" style={styles.loading}>
          <ActivityIndicator color={palette.primary} />
          <Text style={[styles.loadingText, { color: palette.muted }]}>Checking your account…</Text>
        </View>
      </Screen>
    );
  }

  // Submitting a bill belongs to an account, so a signed-out visitor signs in
  // first. A signed-in person goes straight to the real form below. This screen
  // is pushed from Activity (or from the `/submit` alias), so the shared
  // header's back action returns to Activity.
  if (!session) return <Redirect href={APP_ROUTES.auth} />;

  function validate(): { nextErrors: FormErrors; amountKobo: number | null } {
    const nextErrors: FormErrors = {};

    if (issuerName.trim().length < 2) {
      nextErrors.issuer = "Enter the bill issuer or a short title for this bill.";
    }

    const amountKobo = parseNairaToKobo(amountText);
    if (amountKobo === null) {
      nextErrors.amount = "Enter the bill amount in naira, for example 25000.";
    } else if (!Number.isSafeInteger(amountKobo) || amountKobo <= 0) {
      nextErrors.amount = "Enter the bill amount in naira, for example 25000.";
    }

    if (explanation.trim().length < 20) {
      nextErrors.explanation = "Describe this bill in at least 20 characters.";
    }

    const due = dueDate.trim();
    if (due.length > 0 && !DATE_PATTERN.test(due)) {
      nextErrors.dueDate = "Use the format YYYY-MM-DD, for example 2026-03-31.";
    }

    if (photos.length === 0) {
      nextErrors.proof = "Attach at least one proof file.";
    }

    return { nextErrors, amountKobo };
  }

  async function submit() {
    if (busy) return;
    setSubmitError(null);

    const { nextErrors, amountKobo } = validate();
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0 || amountKobo === null) {
      setSubmitError("Check the highlighted details below, then try again.");
      return;
    }

    setBusy(true);
    const result = await submitBillRequest({
      category,
      amountKobo,
      issuerName: issuerName.trim(),
      explanation: explanation.trim(),
      displayName: displayName.trim() || null,
      billReference: billReference.trim() || null,
      dueDate: dueDate.trim() || null,
      files: photos.map(evidenceToSubmitFile),
    });
    setBusy(false);

    if (result.status !== "ok" || !result.id) {
      // The entered values stay on screen so the person can simply retry.
      setSubmitError(result.error ?? "We could not submit your bill right now. Please try again.");
      return;
    }

    tapFeedback();
    // replace, not push: back never returns to the submitted form.
    router.replace(billDetailRoute(result.id));
  }

  return (
    <Screen title="Submit a bill" back>
      <OfflineBanner label="You are offline. The form still works, but sending your bill needs a connection." />
      <Notice text="Helpr reviews every bill before it appears in Discover. Your proof files stay private to your account and the review team." />

      <View testID="submit-bill-form" style={styles.section}>
        <Text style={[styles.sectionTitle, { color: palette.text }]}>Bill category</Text>
        <View style={styles.chipRow}>
          {BILL_CATEGORIES.map((option) => {
            const selected = option === category;
            const icon = (CATEGORY_ICONS[option] ?? CATEGORY_ICONS.other) as
              | "flash-outline"
              | "medkit-outline"
              | "school-outline"
              | "water-outline"
              | "home-outline"
              | "receipt-outline";
            return (
              <Pressable
                key={option}
                accessibilityRole="button"
                accessibilityLabel={CATEGORY_LABELS[option]}
                accessibilityState={{ selected }}
                onPress={() => {
                  tapFeedback();
                  setCategory(option);
                }}
                style={[
                  styles.chip,
                  {
                    backgroundColor: selected ? palette.sage : palette.surface,
                    borderColor: selected ? palette.primary : palette.border,
                  },
                ]}
              >
                <Ionicons
                  name={icon}
                  size={14}
                  color={selected ? palette.primary : palette.muted}
                />
                <Text
                  style={[styles.chipText, { color: selected ? palette.primary : palette.text }]}
                >
                  {CATEGORY_LABELS[option]}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      <View style={styles.section}>
        <TextField
          label="Bill issuer or title"
          value={issuerName}
          onChangeText={(text) => {
            setIssuerName(text);
            if (errors.issuer) setErrors((current) => ({ ...current, issuer: undefined }));
          }}
          placeholder="For example, Ikeja Electric"
          autoCapitalize="words"
          editable={!busy}
        />
        {errors.issuer ? (
          <Text accessibilityRole="alert" style={[styles.error, { color: palette.danger }]}>
            {errors.issuer}
          </Text>
        ) : null}

        <TextField
          label="Amount in naira"
          value={amountText}
          onChangeText={(text) => {
            setAmountText(text);
            if (errors.amount) setErrors((current) => ({ ...current, amount: undefined }));
          }}
          placeholder="For example, 25000"
          keyboardType="number-pad"
          editable={!busy}
        />
        {errors.amount ? (
          <Text accessibilityRole="alert" style={[styles.error, { color: palette.danger }]}>
            {errors.amount}
          </Text>
        ) : null}

        <TextField
          label="What is this bill for?"
          value={explanation}
          onChangeText={(text) => {
            setExplanation(text);
            if (errors.explanation) {
              setErrors((current) => ({ ...current, explanation: undefined }));
            }
          }}
          placeholder="Tell us briefly why you need help with this bill"
          multiline
          style={styles.multiline}
          editable={!busy}
        />
        {errors.explanation ? (
          <Text accessibilityRole="alert" style={[styles.error, { color: palette.danger }]}>
            {errors.explanation}
          </Text>
        ) : null}

        <TextField
          label="Name to show on the bill"
          value={displayName}
          onChangeText={setDisplayName}
          placeholder="Optional — a first name keeps you private"
          autoCapitalize="words"
          editable={!busy}
        />

        <TextField
          label="Bill reference"
          value={billReference}
          onChangeText={setBillReference}
          placeholder="Optional — the reference printed on the bill"
          autoCapitalize="characters"
          editable={!busy}
        />

        <TextField
          label="Due date"
          value={dueDate}
          onChangeText={(text) => {
            setDueDate(text);
            if (errors.dueDate) setErrors((current) => ({ ...current, dueDate: undefined }));
          }}
          placeholder="Optional — YYYY-MM-DD"
          autoCapitalize="none"
          editable={!busy}
        />
        {errors.dueDate ? (
          <Text accessibilityRole="alert" style={[styles.error, { color: palette.danger }]}>
            {errors.dueDate}
          </Text>
        ) : null}
      </View>

      <View>
        <EvidencePicker photos={photos} onChange={setPhotos} />
        {errors.proof ? (
          <Text accessibilityRole="alert" style={[styles.error, { color: palette.danger }]}>
            {errors.proof}
          </Text>
        ) : null}
      </View>

      {submitError ? (
        <Notice
          text={submitError}
          tone="error"
          actionLabel={busy ? undefined : "Try again"}
          onAction={busy ? undefined : () => void submit()}
        />
      ) : null}

      <Button label="Submit bill for review" busy={busy} disabled={busy} onPress={() => void submit()} />

      <Text style={[styles.footnote, { color: palette.muted }]}>
        Your bill is saved as pending review. Helpr never shares identity documents, phone numbers
        or account numbers, and payments go directly to the bill issuer.
      </Text>
    </Screen>
  );
}

const styles = StyleSheet.create({
  loading: { alignItems: "center", gap: spacing.sm, paddingVertical: spacing.xl },
  loadingText: { fontSize: typeScale.small },
  section: { gap: spacing.sm },
  sectionTitle: { fontSize: 15, fontWeight: "700" },
  chipRow: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: spacing.sm,
    paddingVertical: 8,
    borderRadius: radius.md,
    borderWidth: 1,
  },
  chipText: { fontSize: 13, fontWeight: "600" },
  multiline: { minHeight: 96, textAlignVertical: "top", paddingTop: spacing.sm },
  error: { fontSize: 13, fontWeight: "600" },
  footnote: { fontSize: 12, lineHeight: 18 },
});
