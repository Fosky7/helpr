import * as Location from "expo-location";

export type LocationResult =
  | { ok: true; latitude: number; longitude: number; accuracyMeters: number | null }
  | { ok: false; reason: "denied" | "unavailable" };

/** The phone's current position. Asks for permission the first time. */
export async function currentLocation(): Promise<LocationResult> {
  const permission = await Location.requestForegroundPermissionsAsync();
  if (!permission.granted) return { ok: false, reason: "denied" };
  try {
    const position = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
    return { ok: true, latitude: position.coords.latitude, longitude: position.coords.longitude, accuracyMeters: position.coords.accuracy };
  } catch {
    return { ok: false, reason: "unavailable" };
  }
}
