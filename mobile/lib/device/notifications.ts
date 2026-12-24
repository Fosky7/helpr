import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }),
});

/** Asks the person to allow notifications. Returns whether they are allowed. */
export async function allowNotifications(): Promise<boolean> {
  if (Platform.OS === "android") {
    await Notifications.setNotificationChannelAsync("default", { name: "General", importance: Notifications.AndroidImportance.DEFAULT });
  }
  const current = await Notifications.getPermissionsAsync();
  if (current.granted) return true;
  return (await Notifications.requestPermissionsAsync()).granted;
}

/** Shows a notification from the app itself, now or after a delay. */
export async function notify(title: string, body: string, afterSeconds = 0): Promise<string | null> {
  if (!(await allowNotifications())) return null;
  return Notifications.scheduleNotificationAsync({
    content: { title, body },
    trigger: afterSeconds > 0 ? { type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL, seconds: afterSeconds } : null,
  });
}

export type PushTokenResult =
  | { ok: true; token: string; provider: "apns" | "fcm" }
  | { ok: false; reason: "denied" | "simulator" | "not-configured" };

/**
 * This phone's address for notifications sent from the backend. Save it in
 * the shared backend against the signed-in account. Android needs the app's
 * Firebase messaging file before the phone can issue one.
 */
export async function pushToken(): Promise<PushTokenResult> {
  if (!Device.isDevice) return { ok: false, reason: "simulator" };
  if (!(await allowNotifications())) return { ok: false, reason: "denied" };
  try {
    const token = await Notifications.getDevicePushTokenAsync();
    return { ok: true, token: String(token.data), provider: Platform.OS === "ios" ? "apns" : "fcm" };
  } catch {
    return { ok: false, reason: "not-configured" };
  }
}

/**
 * Runs the handler when the person taps a Helpr notification, with the data
 * payload the backend attached. Returns an unsubscribe function.
 */
export function onNotificationTap(handler: (data: Record<string, unknown>) => void): () => void {
  const subscription = Notifications.addNotificationResponseReceivedListener((response) => {
    const payload = response.notification.request.content.data;
    const data =
      payload && typeof payload === "object" && !Array.isArray(payload)
        ? (payload as Record<string, unknown>)
        : {};
    handler(data);
  });
  return () => subscription.remove();
}

/** Clears the app icon badge once the person has opened their inbox. */
export async function clearBadge(): Promise<void> {
  try {
    await Notifications.setBadgeCountAsync(0);
  } catch {
    // Some phones do not support badges; the inbox is still correct without it.
  }
}
