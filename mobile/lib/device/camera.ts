import * as ImagePicker from "expo-image-picker";

export type PhotoResult =
  | { ok: true; uri: string; width: number; height: number; mimeType: string | null }
  | { ok: false; reason: "denied" | "cancelled" };

function fromPicker(result: ImagePicker.ImagePickerResult): PhotoResult {
  const asset = result.canceled ? undefined : result.assets[0];
  if (!asset) return { ok: false, reason: "cancelled" };
  return { ok: true, uri: asset.uri, width: asset.width, height: asset.height, mimeType: asset.mimeType ?? null };
}

/** Opens the camera. Asks for permission the first time. */
export async function takePhoto(): Promise<PhotoResult> {
  const permission = await ImagePicker.requestCameraPermissionsAsync();
  if (!permission.granted) return { ok: false, reason: "denied" };
  return fromPicker(await ImagePicker.launchCameraAsync({ mediaTypes: ["images"], quality: 0.8 }));
}

/** Lets the person choose a photo from their library. */
export async function choosePhoto(): Promise<PhotoResult> {
  const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!permission.granted) return { ok: false, reason: "denied" };
  return fromPicker(await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 0.8 }));
}

/** The photo's bytes, ready to upload to the shared backend's storage. */
export async function photoBytes(uri: string): Promise<ArrayBuffer> {
  const response = await fetch(uri);
  return response.arrayBuffer();
}
