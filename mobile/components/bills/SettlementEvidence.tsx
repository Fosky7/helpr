import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { choosePhoto, takePhoto } from "@/lib/device/camera";
import { tapFeedback } from "@/lib/device/haptics";
import { radius, spacing, usePalette } from "@/lib/theme";
import {
  loadSettlementEvidence,
  uploadSettlementEvidence,
  type SettlementEvidenceItem,
  type SettlementEvidenceKind,
} from "@/lib/settlement";

const KIND_OPTIONS: { value: SettlementEvidenceKind; label: string }[] = [
  { value: "receipt", label: "Issuer receipt" },
  { value: "issuer_confirmation", label: "Issuer confirmation" },
  { value: "transfer_proof", label: "Transfer proof" },
  { value: "other", label: "Other" },
];

function kindLabel(kind: SettlementEvidenceKind): string {
  return KIND_OPTIONS.find((option) => option.value === kind)?.label ?? "Other";
}

interface Props {
  settlementId: string;
  /** False when the signed-in account may not add evidence for this settlement. */
  canUpload?: boolean;
  onCountChange?: (count: number) => void;
}

/**
 * Evidence attached to one settlement: the issuer receipt, a confirmation from
 * the issuer, or the Paystack transfer proof. Files stay in private storage;
 * this only shows what has been recorded.
 */
export function SettlementEvidence({ settlementId, canUpload = true, onCountChange }: Props) {
  const palette = usePalette();
  const [items, setItems] = useState<SettlementEvidenceItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [kind, setKind] = useState<SettlementEvidenceKind>("receipt");
  const [note, setNote] = useState("");

  const refresh = useCallback(async () => {
    setLoading(true);
    const result = await loadSettlementEvidence(settlementId);
    if (result.error) {
      setError(result.error);
    } else {
      setItems(result.items);
      setError(null);
      onCountChange?.(result.items.length);
    }
    setLoading(false);
  }, [settlementId, onCountChange]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function add(source: "camera" | "library") {
    tapFeedback();
    if (uploading) return;
    setError(null);

    const picked = source === "camera" ? await takePhoto() : await choosePhoto();
    if (!picked.ok) {
      if (picked.reason === "denied") {
        setError(
          source === "camera"
            ? "Camera access is off. Turn it on in your phone settings to photograph the receipt."
            : "Photo library access is off. Turn it on in your phone settings to choose a file.",
        );
      }
      return;
    }

    setUploading(true);
    const result = await uploadSettlementEvidence({
      settlementId,
      kind,
      localUri: picked.uri,
      mimeType: picked.mimeType ?? "image/jpeg",
      sizeBytes: null,
      note: note.trim() || null,
    });
    setUploading(false);

    if (result.error || !result.item) {
      setError(result.error ?? "We could not attach that file. Please try again.");
      return;
    }

    setNote("");
    await refresh();
  }

  return (
    <View style={styles.wrap}>
      <Text style={[styles.heading, { color: palette.text }]}>Settlement evidence</Text>
      <Text style={[styles.hint, { color: palette.muted }]}>
        Keep the issuer receipt, the issuer&apos;s confirmation or the Paystack transfer proof here.
        A bill is only marked settled once evidence is attached.
      </Text>

      {loading ? (
        <ActivityIndicator color={palette.primary} />
      ) : items.length === 0 ? (
        <Text style={[styles.empty, { color: palette.muted }]}>No evidence attached yet.</Text>
      ) : (
        <View style={styles.list}>
          {items.map((item) => (
            <View
              key={item.id}
              style={[styles.row, { backgroundColor: palette.surface, borderColor: palette.border }]}
            >
              <Ionicons name="document-attach-outline" size={18} color={palette.text} />
              <View style={styles.rowText}>
                <Text style={[styles.rowTitle, { color: palette.text }]}>{kindLabel(item.kind)}</Text>
                <Text style={[styles.rowMeta, { color: palette.muted }]}>
                  {new Date(item.createdAt).toLocaleString("en-NG", {
                    day: "numeric",
                    month: "short",
                    year: "numeric",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </Text>
                {item.note ? (
                  <Text style={[styles.rowNote, { color: palette.muted }]}>{item.note}</Text>
                ) : null}
              </View>
            </View>
          ))}
        </View>
      )}

      {error ? (
        <Text accessibilityRole="alert" style={[styles.error, { color: palette.danger }]}>
          {error}
        </Text>
      ) : null}

      {canUpload ? (
        <View style={styles.form}>
          <Text style={[styles.label, { color: palette.text }]}>What is this evidence?</Text>
          <View style={styles.chips}>
            {KIND_OPTIONS.map((option) => {
              const selected = option.value === kind;
              return (
                <Pressable
                  key={option.value}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  accessibilityLabel={option.label}
                  onPress={() => {
                    tapFeedback();
                    setKind(option.value);
                  }}
                  style={[
                    styles.chip,
                    {
                      backgroundColor: selected ? palette.primary : palette.surface,
                      borderColor: selected ? palette.primary : palette.border,
                    },
                  ]}
                >
                  <Text style={[styles.chipText, { color: selected ? palette.onPrimary : palette.text }]}>
                    {option.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <Text style={[styles.label, { color: palette.text }]}>Note (optional)</Text>
          <TextInput
            value={note}
            onChangeText={setNote}
            placeholder="e.g. DISCO confirmed payment on 12 Jan"
            placeholderTextColor={palette.muted}
            accessibilityLabel="Evidence note"
            style={[
              styles.input,
              { color: palette.text, borderColor: palette.border, backgroundColor: palette.surface },
            ]}
          />

          <View style={styles.actions}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Take a photo of the settlement evidence"
              accessibilityState={{ disabled: uploading, busy: uploading }}
              disabled={uploading}
              onPress={() => {
                void add("camera");
              }}
              style={({ pressed }) => [
                styles.action,
                { borderColor: palette.border, backgroundColor: palette.surface },
                (pressed || uploading) && styles.dimmed,
              ]}
            >
              <Ionicons name="camera-outline" size={18} color={palette.text} />
              <Text style={[styles.actionText, { color: palette.text }]}>Take photo</Text>
            </Pressable>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Choose a settlement evidence file"
              accessibilityState={{ disabled: uploading, busy: uploading }}
              disabled={uploading}
              onPress={() => {
                void add("library");
              }}
              style={({ pressed }) => [
                styles.action,
                { borderColor: palette.border, backgroundColor: palette.surface },
                (pressed || uploading) && styles.dimmed,
              ]}
            >
              <Ionicons name="images-outline" size={18} color={palette.text} />
              <Text style={[styles.actionText, { color: palette.text }]}>Choose file</Text>
            </Pressable>
          </View>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.sm },
  heading: { fontSize: 15, fontWeight: "700" },
  hint: { fontSize: 13, lineHeight: 19 },
  empty: { fontSize: 13 },
  list: { gap: spacing.xs },
  row: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: spacing.sm,
    borderWidth: 1,
    borderRadius: radius.md,
    padding: spacing.sm,
  },
  rowText: { flex: 1, gap: 2 },
  rowTitle: { fontSize: 14, fontWeight: "600" },
  rowMeta: { fontSize: 12 },
  rowNote: { fontSize: 13, lineHeight: 18 },
  error: { fontSize: 13, lineHeight: 19 },
  form: { gap: spacing.xs },
  label: { fontSize: 13, fontWeight: "600", marginTop: spacing.xs },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs },
  chip: { borderWidth: 1, borderRadius: radius.sm, paddingHorizontal: spacing.sm, paddingVertical: 6 },
  chipText: { fontSize: 13, fontWeight: "600" },
  input: {
    minHeight: 44,
    borderWidth: 1,
    borderRadius: radius.md,
    paddingHorizontal: spacing.sm,
    fontSize: 14,
  },
  actions: { flexDirection: "row", gap: spacing.sm, marginTop: spacing.xs },
  action: {
    flex: 1,
    minHeight: 48,
    borderRadius: radius.md,
    borderWidth: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.xs,
    paddingHorizontal: spacing.sm,
  },
  actionText: { fontSize: 14, fontWeight: "600" },
  dimmed: { opacity: 0.55 },
});
