import { useState } from "react";
import { Modal, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Button } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Notice";
import { requireBackend } from "@/lib/backend";
import { resultFeedback, tapFeedback } from "@/lib/device/haptics";
import { shareText } from "@/lib/device/share";
import { radius, spacing, type as typeScale, usePalette } from "@/lib/theme";

/**
 * Share and report actions for one bill request.
 *
 * Sharing goes through the phone's own share sheet. Reporting goes through the
 * shared backend's `report_suspicious_bill` function, which records the report
 * for the Helpr team and enforces its own rules (signed in, one live report per
 * bill, a written reason). Example bills are display-only, so they can never be
 * reported as if they were a real request.
 */
export interface BillActionsProps {
  billId: string;
  /** Approved display name of the person the bill belongs to. */
  requesterName: string;
  categoryLabel: string;
  /** The amount still needed, already formatted. */
  remainingLabel: string;
  isExample?: boolean;
  signedIn: boolean;
  /** Called when a signed-out reader taps Report. */
  onSignInRequired?: () => void;
}

const REPORT_KINDS = [
  { key: "fraud_signal", label: "Looks like fraud" },
  { key: "duplicate_bill", label: "Duplicate bill" },
  { key: "suspect_document", label: "Fake document" },
  { key: "impersonation", label: "Impersonation" },
  { key: "other", label: "Something else" },
] as const;

type ReportKind = (typeof REPORT_KINDS)[number]["key"];

function messageFrom(error: unknown): string {
  if (error && typeof error === "object" && "message" in error) {
    const text = String((error as { message?: unknown }).message ?? "").trim();
    if (text.length > 0) return text;
  }
  return "We could not send that report right now. Check your connection and try again.";
}

export function BillActions({
  billId,
  requesterName,
  categoryLabel,
  remainingLabel,
  isExample,
  signedIn,
  onSignInRequired,
}: BillActionsProps) {
  const palette = usePalette();
  const [shareError, setShareError] = useState<string | null>(null);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportKind, setReportKind] = useState<ReportKind>("fraud_signal");
  const [reportNote, setReportNote] = useState("");
  const [reportError, setReportError] = useState<string | null>(null);
  const [reportBusy, setReportBusy] = useState(false);
  const [reported, setReported] = useState(false);

  async function handleShare() {
    tapFeedback();
    setShareError(null);
    const message =
      `Helpr: help cover ${requesterName}'s ${categoryLabel} bill. ` +
      `${remainingLabel} still needed. Open Helpr to give towards this bill.`;
    try {
      await shareText(message);
    } catch {
      setShareError("Your phone could not open the share sheet. Please try again.");
    }
  }

  function openReport() {
    tapFeedback();
    if (isExample) return;
    if (!signedIn) {
      if (onSignInRequired) onSignInRequired();
      return;
    }
    setReportError(null);
    setReportOpen(true);
  }

  async function submitReport() {
    const clean = reportNote.trim();
    if (clean.length < 10) {
      setReportError("Tell us briefly why this bill looks suspicious (at least 10 characters).");
      return;
    }
    setReportBusy(true);
    setReportError(null);
    try {
      const { error } = await requireBackend().rpc("report_suspicious_bill", {
        p_bill_request_id: billId,
        p_kind: reportKind,
        p_summary: clean,
      });
      setReportBusy(false);
      if (error) {
        resultFeedback(false);
        setReportError(messageFrom(error));
        return;
      }
      resultFeedback(true);
      setReportOpen(false);
      setReportNote("");
      setReportKind("fraud_signal");
      setReported(true);
    } catch (error) {
      setReportBusy(false);
      resultFeedback(false);
      setReportError(messageFrom(error));
    }
  }

  return (
    <View style={styles.wrap}>
      <View style={styles.row}>
        <View style={styles.cell}>
          <Button label="Share this bill" variant="secondary" onPress={() => void handleShare()} />
        </View>
        {!isExample ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Report this bill"
            hitSlop={8}
            onPress={openReport}
            style={styles.reportLink}
          >
            <Ionicons name="flag-outline" size={16} color={palette.muted} />
            <Text style={[styles.reportText, { color: palette.muted }]}>Report this bill</Text>
          </Pressable>
        ) : null}
      </View>

      {shareError ? <Notice text={shareError} tone="error" /> : null}
      {reported ? (
        <Notice text="Thank you. Our team will review this bill and take action if needed." />
      ) : null}

      <Modal
        visible={reportOpen}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (!reportBusy) setReportOpen(false);
        }}
      >
        <View style={[styles.backdrop, { backgroundColor: "rgba(0,0,0,0.45)" }]}>
          <View
            style={[
              styles.sheet,
              { backgroundColor: palette.surface, borderColor: palette.border },
            ]}
          >
            <Text accessibilityRole="header" style={[styles.sheetTitle, { color: palette.text }]}>
              Report this bill
            </Text>
            <Text style={[styles.sheetBody, { color: palette.muted }]}>
              Tell us what looks wrong. Only the Helpr team sees your report.
            </Text>

            <Text style={[styles.label, { color: palette.muted }]}>What is the problem?</Text>
            <View style={styles.kindRow}>
              {REPORT_KINDS.map((item) => {
                const selected = reportKind === item.key;
                return (
                  <Pressable
                    key={item.key}
                    accessibilityRole="button"
                    accessibilityLabel={item.label}
                    accessibilityState={{ selected }}
                    onPress={() => {
                      tapFeedback();
                      setReportKind(item.key);
                    }}
                    style={[
                      styles.kind,
                      {
                        backgroundColor: selected ? palette.sage : palette.background,
                        borderColor: selected ? palette.primary : palette.border,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.kindText,
                        { color: selected ? palette.primary : palette.muted },
                      ]}
                    >
                      {item.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <Text style={[styles.label, { color: palette.muted }]}>What did you notice?</Text>
            <TextInput
              value={reportNote}
              onChangeText={setReportNote}
              placeholder="Explain briefly why this bill looks suspicious"
              placeholderTextColor={palette.muted}
              accessibilityLabel="Report details"
              multiline
              editable={!reportBusy}
              style={[
                styles.input,
                {
                  color: palette.text,
                  borderColor: palette.border,
                  backgroundColor: palette.background,
                },
              ]}
            />

            {reportError ? <Notice text={reportError} tone="error" /> : null}

            <View style={styles.sheetActions}>
              <Button
                label="Send report"
                busy={reportBusy}
                onPress={() => void submitReport()}
              />
              <Button
                label="Cancel"
                variant="secondary"
                onPress={() => {
                  tapFeedback();
                  if (!reportBusy) setReportOpen(false);
                }}
              />
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

export default BillActions;

const styles = StyleSheet.create({
  wrap: { gap: spacing.sm },
  row: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: spacing.sm },
  cell: { flexGrow: 1, minWidth: 180 },
  reportLink: { flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 6 },
  reportText: { fontSize: 13, fontWeight: "600", textDecorationLine: "underline" },
  backdrop: { flex: 1, alignItems: "center", justifyContent: "center", padding: spacing.md },
  sheet: {
    width: "100%",
    maxWidth: 460,
    borderWidth: 1,
    borderRadius: radius.lg,
    padding: spacing.md,
    gap: spacing.sm,
  },
  sheetTitle: { fontSize: typeScale.heading, fontWeight: "700" },
  sheetBody: { fontSize: typeScale.small, lineHeight: 19 },
  label: { fontSize: 12, fontWeight: "700", letterSpacing: 0.4, textTransform: "uppercase" },
  kindRow: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs },
  kind: {
    borderWidth: 1,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: 6,
  },
  kindText: { fontSize: 13, fontWeight: "600" },
  input: {
    borderWidth: 1,
    borderRadius: radius.md,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.sm,
    fontSize: typeScale.body,
    minHeight: 96,
    textAlignVertical: "top",
  },
  sheetActions: { gap: spacing.xs },
});
