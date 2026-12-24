import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Location from "expo-location";
import * as TaskManager from "expo-task-manager";

// Location while the app is closed or behind another app. The phone starts the
// app silently to deliver positions, so this file must be imported once from
// app/_layout.tsx: that is what makes the task below exist at that moment.
const TASK = "background-location";
const STORE = "background-location-points";
const KEEP = 200;

export type BackgroundPoint = { latitude: number; longitude: number; accuracyMeters: number | null; at: number };
export type BackgroundStart =
  | { ok: true }
  | { ok: false; reason: "denied" | "background-denied" | "unavailable" };

type Handler = (points: BackgroundPoint[]) => void | Promise<void>;
let handler: Handler | null = null;

/**
 * Runs for every batch of positions, also when no screen is open. Set it at
 * the top level of a file imported by app/_layout.tsx, not inside a component.
 */
export function onBackgroundLocation(next: Handler | null): void {
  handler = next;
}

TaskManager.defineTask<{ locations?: Location.LocationObject[] }>(TASK, async ({ data, error }) => {
  if (error || !data?.locations?.length) return;
  const points: BackgroundPoint[] = data.locations.map((item) => ({
    latitude: item.coords.latitude, longitude: item.coords.longitude, accuracyMeters: item.coords.accuracy, at: item.timestamp,
  }));
  try {
    const saved = JSON.parse((await AsyncStorage.getItem(STORE)) ?? "[]") as BackgroundPoint[];
    await AsyncStorage.setItem(STORE, JSON.stringify([...saved, ...points].slice(-KEEP)));
  } catch { /* the handler below still receives the positions */ }
  try { await handler?.(points); } catch { /* one failed delivery must not stop tracking */ }
});

/**
 * Starts location updates that continue in the background. Asks first for
 * location while using the app, then for "always". Android shows a permanent
 * notice with the given title and text while it runs; say on screen why the
 * app needs this before calling it.
 */
export async function startBackgroundLocation(notice: { title: string; body: string }, options: { everyMeters?: number; everySeconds?: number } = {}): Promise<BackgroundStart> {
  const foreground = await Location.requestForegroundPermissionsAsync();
  if (!foreground.granted) return { ok: false, reason: "denied" };
  const background = await Location.requestBackgroundPermissionsAsync();
  if (!background.granted) return { ok: false, reason: "background-denied" };
  try {
    await Location.startLocationUpdatesAsync(TASK, {
      accuracy: Location.Accuracy.Balanced,
      distanceInterval: options.everyMeters ?? 50,
      timeInterval: (options.everySeconds ?? 60) * 1000,
      pausesUpdatesAutomatically: true,
      showsBackgroundLocationIndicator: true,
      foregroundService: { notificationTitle: notice.title, notificationBody: notice.body },
    });
    return { ok: true };
  } catch {
    return { ok: false, reason: "unavailable" };
  }
}

export async function stopBackgroundLocation(): Promise<void> {
  try { if (await Location.hasStartedLocationUpdatesAsync(TASK)) await Location.stopLocationUpdatesAsync(TASK); } catch { /* already stopped */ }
}

export async function backgroundLocationRunning(): Promise<boolean> {
  try { return await Location.hasStartedLocationUpdatesAsync(TASK); } catch { return false; }
}

/** The latest positions kept on the phone (up to 200), oldest first. */
export async function recentBackgroundLocations(): Promise<BackgroundPoint[]> {
  try { return JSON.parse((await AsyncStorage.getItem(STORE)) ?? "[]") as BackgroundPoint[]; } catch { return []; }
}

export async function clearBackgroundLocations(): Promise<void> {
  await AsyncStorage.removeItem(STORE);
}
