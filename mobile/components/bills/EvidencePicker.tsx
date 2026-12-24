import { Image, Pressable, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { choosePhoto, takePhoto } from "@/lib/device/camera";
import { tapFeedback } from "@/lib/device/haptics";
import { radius, spacing, usePalette } from "@/lib/theme";

/** One piece of evidence the requester attached to a bill request. */
export interface EvidencePhoto {
  id: string;
  uri: string;
  width: number;
  height: number;
  mimeType: string | null;
}

interface Props {
  photos: EvidencePhoto[];
  onChange: (next: EvidencePhoto[]) => void;
  max?: number;
  label?: string;
  hint?: string;
  /** Shown when a permission is refused, so the screen can explain it. */
  onProblem?: (message: string) => void;
}

function newId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Collects bill or invoice photographs for a request. Each photo stays on the
 * phone until the requester submits; nothing is uploaded from here.
 */
export function EvidencePicker({
  photos,
  onChange,
  max = 4,
  label = "Bill or invoice photos",
  hint = "A clear photo of the bill, with the amount and provider visible. Never photograph card numbers.",
  onProblem,
}: Props) {
  const palette = usePalette();
  const full = photos.length >= max;

  async function add(source: "camera" | "library") {
    tapFeedback();
    const result = source === "camera" ? await takePhoto() : await choosePhoto();
    if (!result.ok) {
      if (result.reason === "denied") {
        onProblem?.(
          source === "camera"
            ? "Camera access is off. Turn it on in your phone settings to photograph the bill."
            : "Photo library access is off. Turn it on in your phone settings to choose a photo.",
        );
      }
      return;
    }
    if (full) return;
    onChange([
      ...photos,
      { id: newId(), uri: result.uri, width: result.width, height: result.height, mimeType: result.mimeType },
    ]);
  }

  function remove(id: string) {
    tapFeedback();
    onChange(photos.filter((p) => p.id !== id));
  }

  return (
    <View style={styles.wrap}>
      <Text style={[styles.label, { color: palette.text }]}>{label}</Text>
      <Text style={[styles.hint, { color: palette.muted }]}>{hint}</Text>

      {photos.length > 0 ? (
        <View style={styles.grid}>
          {photos.map((photo, index) => (
            <View key={photo.id} style={[styles.thumbBox, { borderColor: palette.border, backgroundColor: palette.surface }]}>
              <Image source={{ uri: photo.uri }} style={styles.thumb} resizeMode="cover" accessibilityLabel={`Attached evidence ${index + 1}`} />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Remove evidence ${index + 1}`}
                onPress={() => remove(photo.id)}
                hitSlop={8}
                style={[styles.remove, { backgroundColor: palette.background, borderColor: palette.border }]}
              >
                <Ionicons name="close" size={16} color={palette.text} />
              </Pressable>
            </View>
          ))}
        </View>
      ) : null}

      <View style={styles.actions}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Take a photo of the bill"
          accessibilityState={{ disabled: full }}
          disabled={full}
          onPress={() => { void add("camera"); }}
          style={({ pressed }) => [
            styles.action,
            { borderColor: palette.border, backgroundColor: palette.surface },
            (pressed || full) && styles.dimmed,
          ]}
        >
          <Ionicons name="camera-outline" size={18} color={palette.text} />
          <Text style={[styles.actionText, { color: palette.text }]}>Take photo</Text>
        </Pressable>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Choose a photo from your library"
          accessibilityState={{ disabled: full }}
          disabled={full}
          onPress={() => { void add("library"); }}
          style={({ pressed }) => [
            styles.action,
            { borderColor: palette.border, backgroundColor: palette.surface },
            (pressed || full) && styles.dimmed,
          ]}
        >
          <Ionicons name="images-outline" size={18} color={palette.text} />
          <Text style={[styles.actionText, { color: palette.text }]}>Choose photo</Text>
        </Pressable>
      </View>

      <Text style={[styles.count, { color: palette.muted }]}>
        {photos.length} of {max} attached
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.sm },
  label: { fontSize: 15, fontWeight: "600" },
  hint: { fontSize: 13, lineHeight: 19 },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  thumbBox: { width: 84, height: 84, borderRadius: radius.md, borderWidth: 1, overflow: "hidden" },
  thumb: { width: "100%", height: "100%" },
  remove: { position: "absolute", top: 4, right: 4, width: 24, height: 24, borderRadius: 12, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  actions: { flexDirection: "row", gap: spacing.sm },
  action: { flex: 1, minHeight: 48, borderRadius: radius.md, borderWidth: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: spacing.xs, paddingHorizontal: spacing.sm },
  actionText: { fontSize: 14, fontWeight: "600" },
  dimmed: { opacity: 0.55 },
  count: { fontSize: 12 },
});
