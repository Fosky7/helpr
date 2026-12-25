import { StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Button } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Notice";
import { radius, spacing, type as typeScale, usePalette } from "@/lib/theme";

/**
 * The review outcome and settlement state of one bill request: whether it is
 * live, why it was rejected, or that Helpr has paid the issuer. An
 * administrator also gets the "mark as paid" action here.
 */
export interface BillStatusPanelProps {
  /** Server status of the request (approved, rejected, bill_settled, …). */
  status: string;
  /** The reviewer's recorded note — the rejection reason when rejected. */
  decisionNote: string | null;
  settledAt: string | null;
  isExample?: boolean;
  /** True only for an administrator while the bill can still be settled. */
  canMarkPaid?: boolean;
  markBusy?: boolean;
  markError?: string | null;
  onMarkPaid?: () => void;
}

const SETTLEABLE = ["approved", "funding_in_progress", "fully_funded", "payment_processing"];

/** True when an administrator may still record that the issuer was paid. */
export function canSettleStatus(status: string): boolean {
  return SETTLEABLE.includes(status);
}

interface StatusCopy {
  icon: "checkmark-circle-outline" | "close-circle-outline" | "time-outline" | "ribbon-outline" | "cash-outline";
  title: string;
  message: string;
  tone: "good" | "bad" | "neutral";
}

function copyFor(status: string, decisionNote: string | null): StatusCopy {
  switch (status) {
    case "rejected":
      return {
        icon: "close-circle-outline",
        title: "Not approved",
        message:
          decisionNote && decisionNote.trim().length > 0
            ? decisionNote.trim()
            : "A Helpr reviewer did not approve this request.",
        tone: "bad",
      };
    case "bill_settled":
      return {
        icon: "ribbon-outline",
        title: "Bill settled",
        message: "Helpr has paid the bill issuer directly. This bill is now closed.",
        tone: "good",
      };
    case "fully_funded":
      return {
        icon: "checkmark-circle-outline",
        title: "Fully funded",
        message: "The full bill has been covered. Helpr is paying the issuer.",
        tone: "good",
      };
    case "payment_processing":
      return {
        icon: "cash-outline",
        title: "Payment in progress",
        message: "Helpr is sending the payment to the bill issuer.",
        tone: "good",
      };
    case "approved":
    case "funding_in_progress":
      return {
        icon: "checkmark-circle-outline",
        title: "Live on Helpr",
        message: "A Helpr reviewer approved this bill and it is open for help.",
        tone: "good",
      };
    case "cancelled":
    case "closed":
      return {
        icon: "time-outline",
        title: "Closed",
        message: "This request is no longer accepting help.",
        tone: "neutral",
      };
    default:
      return {
        icon: "time-outline",
        title: "Waiting for review",
        message: "A Helpr reviewer will check this request before it goes live.",
        tone: "neutral",
      };
  }
}

export function BillStatusPanel({
  status,
  decisionNote,
  settledAt,
  isExample,
  canMarkPaid,
  markBusy,
  markError,
  onMarkPaid,
}: BillStatusPanelProps) {
  const palette = usePalette();
  const copy = copyFor(status, decisionNote);
  const accent =
    copy.tone === "good" ? palette.primary : copy.tone === "bad" ? palette.danger ?? palette.text : palette.muted;

  return (
    <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
      <View style={styles.headRow}>
        <Ionicons name={copy.icon} size={18} color={accent} />
        <Text accessibilityRole="header" style={[styles.title, { color: accent }]}>
          {copy.title}
        </Text>
      </View>
      <Text style={[styles.message, { color: palette.text }]}>{copy.message}</Text>
      {status === "bill_settled" && settledAt ? (
        <Text style={[styles.meta, { color: palette.muted }]}>{`Settled on ${settledAt.slice(0, 10)}`}</Text>
      ) : null}
      {isExample ? (
        <View style={[styles.exampleChip, { backgroundColor: palette.sage }]}>
          <Text style={[styles.exampleText, { color: palette.primary }]}>Example bill</Text>
        </View>
      ) : null}
      {markError ? <Notice text={markError} tone="error" /> : null}
      {canMarkPaid && onMarkPaid ? (
        <Button
          label="Mark as paid"
          variant="secondary"
          busy={markBusy}
          onPress={onMarkPaid}
        />
      ) : null}
    </View>
  );
}

export default BillStatusPanel;

const styles = StyleSheet.create({
  card: {
    borderWidth: 1,
    borderRadius: radius.lg,
    padding: spacing.md,
    gap: spacing.xs,
  },
  headRow: { flexDirection: "row", alignItems: "center", gap: spacing.xs },
  title: { fontSize: typeScale.body, fontWeight: "700" },
  message: { fontSize: typeScale.small, lineHeight: 20 },
  meta: { fontSize: 12 },
  exampleChip: {
    alignSelf: "flex-start",
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
    borderRadius: radius.sm,
  },
  exampleText: { fontSize: 12, fontWeight: "700" },
});
