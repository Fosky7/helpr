import { useState } from "react";
import { Image, Pressable, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import * as DocumentPicker from "expo-document-picker";
import * as ImagePicker from "expo-image-picker";
import { Notice } from "@/components/ui/Notice";
import { photoBytes, takePhoto } from "@/lib/device/camera";
import { tapFeedback } from "@/lib/device/haptics";
import {
  MAX_PROOF_BYTES,
  MAX_PROOF_FILES,
  PROOF_MIME_TYPES,
  type SubmitBillFile,
} from "@/lib/requests";
import { radius, spacing, usePalette } from "@/lib/theme";

/** One piece of proof the requester attached to a bill request. */
export interface EvidencePhoto {
  id: string;
  uri: string;
  width: number;
  height: number;
  mimeType: string | null;
  /** Original file name, when the picker reported one. */
  name?: string;
  /** File size in bytes, when the device reported it. */
  sizeBytes?: number;
  /** "pdf" draws a document tile instead of a photo preview. */
  kind?: "image" | "pdf";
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

const MAX_PROOF_MB = Math.max(1, Math.round(MAX_PROOF_BYTES / (1024 * 1024)));
const UNSUPPORTED_MESSAGE = "Only JPG, PNG or PDF proof files are accepted.";
const TOO_LARGE_MESSAGE = `Each proof file must be ${MAX_PROOF_MB} MB or smaller.`;

function tooManyMessage(max: number): string {
  return `You can attach up to ${max} proof files.`;
}

function newId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/** Trusts the picker's type unless it is missing or generic, then reads the name. */
function inferMimeType(name: string, reported: string | null | undefined): string | null {
  const given = (reported ?? "").toLowerCase().split(";")[0].trim();
  if (given === "image/jpg" || given === "image/pjpeg") return "image/jpeg";
  if (PROOF_MIME_TYPES.includes(given)) return given;
  if (given && given !== "application/octet-stream") return given;
  const lower = name.toLowerCase();
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".pdf")) return "application/pdf";
  return given || null;
}

function isSupportedMime(mime: string | null): boolean {
  return mime !== null && PROOF_MIME_TYPES.includes(mime);
}

/** Validates one chosen file against the accepted types and size limit. */
function checkFile(
  name: string,
  reportedMime: string | null | undefined,
  sizeBytes: number | undefined,
): { mime: string; problem: string | null } {
  const mime = inferMimeType(name, reportedMime);
  if (!isSupportedMime(mime) || !mime) {
    return { mime: mime ?? "application/octet-stream", problem: UNSUPPORTED_MESSAGE };
  }
  if (typeof sizeBytes === "number" && sizeBytes > MAX_PROOF_BYTES) {
    return { mime, problem: TOO_LARGE_MESSAGE };
  }
  return { mime, problem: null };
}

/** Turns an attached proof into the file record the submit call uploads. */
export function evidenceToSubmitFile(photo: EvidencePhoto): SubmitBillFile {
  const isPdf = photo.kind === "pdf" || photo.mimeType === "application/pdf";
  return {
    uri: photo.uri,
    name: photo.name?.trim() || (isPdf ? "proof.pdf" : "proof.jpg"),
    mimeType: photo.mimeType || (isPdf ? "application/pdf" : "image/jpeg"),
    sizeBytes: photo.sizeBytes && photo.sizeBytes > 0 ? photo.sizeBytes : 1,
  };
}

/**
 * Collects bill or invoice proof for a request: up to 5 files, JPG, PNG or PDF,
 * 5 MB each, in one pass or one at a time. Each file gets a preview and its own
 * remove button, and unsupported or oversized files are refused on the spot.
 * Nothing is uploaded from here — the bytes leave the phone only on submit.
 */
export function EvidencePicker({
  photos,
  onChange,
  max = MAX_PROOF_FILES,
  label = "Proof of this bill",
  hint,
  onProblem,
}: Props) {
  const palette = usePalette();
  const [problem, setProblem] = useState<string | null>(null);
  const full = photos.length >= max;

  function report(message: string, permission = false) {
    setProblem(message);
    if (permission) onProblem?.(message);
  }

  async function addFromLibrary() {
    tapFeedback();
    const room = max - photos.length;
    if (room <= 0) {
      setProblem(tooManyMessage(max));
      return;
    }
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      report(
        "Photo library access is off. Turn it on in your phone settings to choose proof photos.",
        true,
      );
      return;
    }
    let result: Awaited<ReturnType<typeof ImagePicker.launchImageLibraryAsync>>;
    try {
      result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        allowsMultipleSelection: true,
        selectionLimit: room,
        quality: 0.8,
      });
    } catch {
      report("We could not open your photo library right now. Please try again.");
      return;
    }
    if (result.canceled) return;

    const accepted: EvidencePhoto[] = [];
    let problemMessage: string | null = null;
    for (const asset of result.assets) {
      if (accepted.length >= room) {
        problemMessage = tooManyMessage(max);
        break;
      }
      const size = typeof asset.fileSize === "number" ? asset.fileSize : undefined;
      const name = asset.fileName?.trim() || `photo-${Date.now()}-${accepted.length + 1}.jpg`;
      const check = checkFile(name, asset.mimeType, size);
      if (check.problem) {
        problemMessage = check.problem;
        continue;
      }
      accepted.push({
        id: newId(),
        uri: asset.uri,
        width: asset.width ?? 0,
        height: asset.height ?? 0,
        mimeType: check.mime,
        name,
        sizeBytes: size,
        kind: check.mime === "application/pdf" ? "pdf" : "image",
      });
    }
    if (accepted.length > 0) onChange([...photos, ...accepted]);
    setProblem(problemMessage);
  }

  async function addDocuments() {
    tapFeedback();
    const room = max - photos.length;
    if (room <= 0) {
      setProblem(tooManyMessage(max));
      return;
    }
    let result: Awaited<ReturnType<typeof DocumentPicker.getDocumentAsync>>;
    try {
      result = await DocumentPicker.getDocumentAsync({
        type: [...PROOF_MIME_TYPES],
        multiple: true,
        copyToCacheDirectory: true,
      });
    } catch {
      report("We could not open your files right now. Please try again.");
      return;
    }
    if (result.canceled) return;

    const accepted: EvidencePhoto[] = [];
    let problemMessage: string | null = null;
    for (const asset of result.assets) {
      if (accepted.length >= room) {
        problemMessage = tooManyMessage(max);
        break;
      }
      const size = typeof asset.size === "number" ? asset.size : undefined;
      const name = asset.name?.trim() || `proof-${Date.now()}-${accepted.length + 1}.pdf`;
      const check = checkFile(name, asset.mimeType, size);
      if (check.problem) {
        problemMessage = check.problem;
        continue;
      }
      accepted.push({
        id: newId(),
        uri: asset.uri,
        width: 0,
        height: 0,
        mimeType: check.mime,
        name,
        sizeBytes: size,
        kind: check.mime === "application/pdf" ? "pdf" : "image",
      });
    }
    if (accepted.length > 0) onChange([...photos, ...accepted]);
    setProblem(problemMessage);
  }

  async function addFromCamera() {
    tapFeedback();
    if (photos.length >= max) {
      setProblem(tooManyMessage(max));
      return;
    }
    const shot = await takePhoto();
    if (!shot.ok) {
      if (shot.reason === "denied") {
        report(
          "Camera access is off. Turn it on in your phone settings to photograph the bill.",
          true,
        );
        return;
      }
      return;
    }
    let size: number | undefined;
    try {
      size = (await photoBytes(shot.uri)).byteLength;
    } catch {
      size = undefined;
    }
    const name = `photo-${Date.now()}.jpg`;
    const check = checkFile(name, shot.mimeType ?? "image/jpeg", size);
    if (check.problem) {
      setProblem(check.problem);
      return;
    }
    onChange([
      ...photos,
      {
        id: newId(),
        uri: shot.uri,
        width: shot.width,
        height: shot.height,
        mimeType: check.mime,
        name,
        sizeBytes: size,
        kind: "image",
      },
    ]);
    setProblem(null);
  }

  function remove(id: string) {
    tapFeedback();
    setProblem(null);
    onChange(photos.filter((p) => p.id !== id));
  }

  return (
    <View style={styles.wrap}>
      <Text style={[styles.label, { color: palette.text }]}>{label}</Text>
      <Text style={[styles.hint, { color: palette.muted }]}>
        {hint ??
          `Up to ${max} files — JPG, PNG or PDF, ${MAX_PROOF_MB} MB each. A clear copy of the bill with the amount and provider visible. Never photograph card numbers.`}
      </Text>

      {photos.length > 0 ? (
        <View style={styles.grid}>
          {photos.map((photo, index) => {
            const isPdf = photo.kind === "pdf" || photo.mimeType === "application/pdf";
            return (
              <View
                key={photo.id}
                style={[
                  styles.thumbBox,
                  { borderColor: palette.border, backgroundColor: palette.surface },
                ]}
              >
                {isPdf ? (
                  <View style={[styles.pdfTile, { backgroundColor: palette.sage }]}>
                    <Ionicons name="document-text-outline" size={22} color={palette.primary} />
                    <Text
                      numberOfLines={1}
                      style={[styles.pdfName, { color: palette.primary }]}
                    >
                      {photo.name ?? `Proof ${index + 1}`}
                    </Text>
                  </View>
                ) : (
                  <Image
                    source={{ uri: photo.uri }}
                    style={styles.thumb}
                    resizeMode="cover"
                    accessibilityLabel={`Attached proof ${index + 1}`}
                  />
                )}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Remove proof ${index + 1}`}
                  onPress={() => remove(photo.id)}
                  hitSlop={8}
                  style={[
                    styles.remove,
                    { backgroundColor: palette.background, borderColor: palette.border },
                  ]}
                >
                  <Ionicons name="close" size={16} color={palette.text} />
                </Pressable>
              </View>
            );
          })}
        </View>
      ) : null}

      {problem ? <Notice text={problem} tone="error" /> : null}

      <View style={styles.actions}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Take a photo of the bill"
          accessibilityState={{ disabled: full }}
          disabled={full}
          onPress={() => {
            void addFromCamera();
          }}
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
          accessibilityLabel="Choose proof photos from your library"
          accessibilityState={{ disabled: full }}
          disabled={full}
          onPress={() => {
            void addFromLibrary();
          }}
          style={({ pressed }) => [
            styles.action,
            { borderColor: palette.border, backgroundColor: palette.surface },
            (pressed || full) && styles.dimmed,
          ]}
        >
          <Ionicons name="images-outline" size={18} color={palette.text} />
          <Text style={[styles.actionText, { color: palette.text }]}>Choose photos</Text>
        </Pressable>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Add a PDF document"
          accessibilityState={{ disabled: full }}
          disabled={full}
          onPress={() => {
            void addDocuments();
          }}
          style={({ pressed }) => [
            styles.action,
            { borderColor: palette.border, backgroundColor: palette.surface },
            (pressed || full) && styles.dimmed,
          ]}
        >
          <Ionicons name="document-attach-outline" size={18} color={palette.text} />
          <Text style={[styles.actionText, { color: palette.text }]}>Add PDF</Text>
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
  pdfTile: {
    width: "100%",
    height: "100%",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    paddingHorizontal: 6,
  },
  pdfName: { fontSize: 10, fontWeight: "600" },
  remove: {
    position: "absolute",
    top: 4,
    right: 4,
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  action: {
    flexGrow: 1,
    flexBasis: "30%",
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
  count: { fontSize: 12 },
});
