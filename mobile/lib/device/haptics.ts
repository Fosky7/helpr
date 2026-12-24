import * as Haptics from "expo-haptics";

/** A light tap, for buttons and toggles. Silent on phones without vibration. */
export function tapFeedback(): void {
  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
}

/** Success or failure feedback after an action finishes. */
export function resultFeedback(ok: boolean): void {
  Haptics.notificationAsync(ok ? Haptics.NotificationFeedbackType.Success : Haptics.NotificationFeedbackType.Error).catch(() => undefined);
}
