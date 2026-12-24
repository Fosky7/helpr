import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import {
  checkContributionAmount,
  computeFeeKobo,
  formatNaira,
  parseNairaToKobo,
  totalChargedKobo,
  type ContributionSettings,
} from "@/lib/contributions";
import { tapFeedback } from "@/lib/device/haptics";
import { koboToInput } from "@/lib/money";
import { radius, spacing, usePalette } from "@/lib/theme";

interface Props {
  /** Limits, suggested chips and disclosed fee — read from the backend. */
  settings: ContributionSettings;
  /** The chosen amount in integer kobo, or null while nothing is chosen. */
  amountKobo: number | null;
  /** Called with the new amount in kobo, or null when the entry is empty. */
  onChange: (kobo: number | null) => void;
  /** What is still outstanding on the bill, so suggestions can fit it. */
  remainingKobo?: number | null;
  disabled?: boolean;
}

/**
 * Suggested contribution chips plus a custom naira entry. Every value here is
 * integer kobo and NGN only; nothing is charged from this component.
 */
export function AmountPicker({
  settings,
  amountKobo,
  onChange,
  remainingKobo = null,
  disabled = false,
}: Props) {
  const palette = usePalette();
  const [text, setText] = useState<string>(amountKobo ? koboToInput(amountKobo) : "");

  // Keep the typed text in step when the amount is chosen elsewhere (a chip,
  // a reset). The donor's own typing is never overwritten mid-edit.
  useEffect(() => {
    if (amountKobo === null) return;
    setText((current) => (parseNairaToKobo(current) === amountKobo ? current : koboToInput(amountKobo)));
  }, [amountKobo]);

  const outstanding = typeof remainingKobo === "number" && remainingKobo > 0 ? remainingKobo : null;

  const suggestions = settings.suggestedKobo.filter((value) => {
    if (value < settings.minKobo || value > settings.maxKobo) return false;
    if (outstanding !== null && value > outstanding) return false;
    return true;
  });

  function choose(amount: number) {
    if (disabled) return;
    tapFeedback();
    setText(koboToInput(amount));
    onChange(amount);
  }

  function handleText(next: string) {
    setText(next);
    if (next.trim().length === 0) {
      onChange(null);
      return;
    }
    onChange(parseNairaToKobo(next));
  }

  const check = amountKobo === null ? null : checkContributionAmount(amountKobo, settings, outstanding);
  const problem = check && !check.ok ? check.message : null;
  const feeKobo = amountKobo && amountKobo > 0 ? computeFeeKobo(amountKobo, settings) : 0;
  const totalKobo = amountKobo && amountKobo > 0 ? totalChargedKobo(amountKobo, settings) : 0;

  return (
    <View style={styles.wrap}>
      <Text style={[styles.label, { color: palette.text }]}>Choose how much to give</Text>

      {suggestions.length > 0 ? (
        <View style={styles.chips}>
          {suggestions.map((value) => {
            const selected = amountKobo === value;
            return (
              <Pressable
                key={value}
                accessibilityRole="button"
                accessibilityLabel={`Give ${formatNaira(value)}`}
                accessibilityState={{ selected, disabled }}
                disabled={disabled}
                onPress={() => choose(value)}
                style={({ pressed }) => [
                  styles.chip,
                  {
                    backgroundColor: selected ? palette.primary : palette.surface,
                    borderColor: selected ? palette.primary : palette.border,
                  },
                  (pressed || disabled) && styles.dimmed,
                ]}
              >
                <Text style={[styles.chipText, { color: selected ? palette.onPrimary : palette.text }]}>
                  {formatNaira(value)}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}

      <Text style={[styles.label, { color: palette.muted }]}>Or enter an amount in naira</Text>
      <View style={[styles.inputRow, { backgroundColor: palette.surface, borderColor: palette.border }]}>
        <Text style={[styles.currency, { color: palette.muted }]} accessibilityElementsHidden>
          {"\u20A6"}
        </Text>
        <TextInput
          accessibilityLabel="Custom amount in naira"
          value={text}
          onChangeText={handleText}
          editable={!disabled}
          keyboardType="decimal-pad"
          placeholder="5000"
          placeholderTextColor={palette.muted}
          style={[styles.input, { color: palette.text }]}
        />
      </View>

      {problem ? (
        <Text accessibilityRole="alert" style={[styles.problem, { color: palette.danger }]}>
          {problem}
        </Text>
      ) : null}

      {amountKobo && amountKobo > 0 && !problem ? (
        <View style={[styles.summary, { backgroundColor: palette.sage }]}>
          <View style={styles.row}>
            <Text style={[styles.rowLabel, { color: palette.text }]}>Contribution</Text>
            <Text style={[styles.rowValue, { color: palette.text }]}>{formatNaira(amountKobo)}</Text>
          </View>
          <View style={styles.row}>
            <Text style={[styles.rowLabel, { color: palette.text }]}>Payment fee</Text>
            <Text style={[styles.rowValue, { color: palette.text }]}>
              {feeKobo > 0 ? formatNaira(feeKobo) : "No fee"}
            </Text>
          </View>
          <View style={[styles.row, styles.totalRow, { borderTopColor: palette.border }]}>
            <Text style={[styles.totalLabel, { color: palette.text }]}>You will be charged</Text>
            <Text style={[styles.totalValue, { color: palette.primary }]}>{formatNaira(totalKobo)}</Text>
          </View>
        </View>
      ) : null}

      <Text style={[styles.hint, { color: palette.muted }]}>
        {`Between ${formatNaira(settings.minKobo)} and ${formatNaira(settings.maxKobo)} per contribution. Naira only.`}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.sm },
  label: { fontSize: 13, fontWeight: "600" },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  chip: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.md,
    borderWidth: 1,
  },
  chipText: { fontSize: 15, fontWeight: "600" },
  dimmed: { opacity: 0.6 },
  inputRow: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: radius.md,
    borderWidth: 1,
    paddingHorizontal: spacing.md,
    minHeight: 52,
  },
  currency: { fontSize: 18, fontWeight: "600", marginRight: spacing.xs },
  input: { flex: 1, fontSize: 18, fontWeight: "600", paddingVertical: spacing.sm },
  problem: { fontSize: 13, lineHeight: 19 },
  summary: { borderRadius: radius.md, padding: spacing.md, gap: spacing.xs },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  rowLabel: { fontSize: 14 },
  rowValue: { fontSize: 14, fontWeight: "600" },
  totalRow: { borderTopWidth: 1, marginTop: spacing.xs, paddingTop: spacing.xs },
  totalLabel: { fontSize: 15, fontWeight: "600" },
  totalValue: { fontSize: 16, fontWeight: "700" },
  note: { fontSize: 12, lineHeight: 18 },
  hint: { fontSize: 12, lineHeight: 18 },
});
