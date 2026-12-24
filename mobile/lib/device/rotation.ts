import { useEffect } from "react";
import { Dimensions, Platform } from "react-native";
import * as ScreenOrientation from "expo-screen-orientation";

// Tablets turn sideways; phones stay upright. Call useTabletRotation() once
// in app/_layout.tsx. Screens read the current shape from useLayout() in
// @/lib/layout (isTablet, isLandscape, columns) and arrange themselves.

/** True on iPads and Android tablets (shortest side of the screen is 600 or more). */
export function isTabletScreen(): boolean {
  const { width, height } = Dimensions.get("screen");
  return Math.min(width, height) >= 600;
}

/** Lets a tablet follow the way it is held, and keeps a phone upright. */
export async function applyRotationRule(): Promise<void> {
  if (Platform.OS !== "ios" && Platform.OS !== "android") return;
  try {
    if (isTabletScreen()) await ScreenOrientation.unlockAsync();
    else await ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP);
  } catch { /* the phone keeps the orientation the app was installed with */ }
}

/** Keeps one screen upright even on a tablet (a camera view, a signature pad). Returns the undo. */
export async function keepUpright(): Promise<() => void> {
  if (Platform.OS !== "ios" && Platform.OS !== "android") return () => {};
  try { await ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP); } catch { /* unchanged */ }
  return () => { void applyRotationRule(); };
}

export function useTabletRotation(): void {
  useEffect(() => { void applyRotationRule(); }, []);
}
