/**
 * Helpr: connectivity awareness.
 *
 * The app ships no network-info package, so connectivity is inferred from a
 * small, cheap probe: the shared backend's health endpoint when a backend is
 * configured, and a 204 no-content check otherwise. A response of any kind
 * means the phone is online; only a network-level failure counts as offline.
 *
 * Screens read this through `useNetworkStatus()` and show the OfflineBanner,
 * never as an excuse to fake data or skip a server check.
 */

import { useEffect, useState } from "react";
import { AppState } from "react-native";

export type NetworkStatus = "online" | "offline" | "unknown";

const PROBE_TIMEOUT_MS = 6000;
const POLL_INTERVAL_MS = 20000;

const backendUrl = (process.env.EXPO_PUBLIC_BACKEND_URL ?? "").trim().replace(/\/+$/, "");

const PROBE_URL =
  backendUrl.length > 0 ? `${backendUrl}/auth/v1/health` : "https://clients3.google.com/generate_204";

let currentStatus: NetworkStatus = "unknown";
let inFlight: Promise<NetworkStatus> | null = null;
let pollTimer: ReturnType<typeof setInterval> | null = null;
let appStateSub: { remove: () => void } | null = null;
const listeners = new Set<(next: NetworkStatus) => void>();

function setStatus(next: NetworkStatus): NetworkStatus {
  if (next !== currentStatus) {
    currentStatus = next;
    listeners.forEach((listener) => {
      try {
        listener(next);
      } catch {
        // A broken listener must never break connectivity tracking.
      }
    });
  }
  return currentStatus;
}

/** The most recently observed status; "unknown" until the first probe. */
export function getNetworkStatus(): NetworkStatus {
  return currentStatus;
}

async function runProbe(): Promise<NetworkStatus> {
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timeout = controller
    ? setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS)
    : null;
  try {
    await fetch(PROBE_URL, {
      method: "GET",
      cache: "no-store",
      signal: controller?.signal,
    });
    // Any response at all — even an error status — proves there is a network.
    return setStatus("online");
  } catch {
    return setStatus("offline");
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

/** Checks connectivity now. Concurrent callers share one probe. */
export function checkConnection(): Promise<NetworkStatus> {
  if (inFlight) return inFlight;
  inFlight = runProbe().finally(() => {
    inFlight = null;
  });
  return inFlight;
}

/** Lets any API call report what it just saw, without waiting for a probe. */
export function reportNetworkReachable(): void {
  setStatus("online");
}

export function reportNetworkFailure(): void {
  setStatus("offline");
}

function startTracking(): void {
  if (pollTimer === null) {
    pollTimer = setInterval(() => {
      void checkConnection();
    }, POLL_INTERVAL_MS);
  }
  if (appStateSub === null) {
    appStateSub = AppState.addEventListener("change", (state) => {
      if (state === "active") void checkConnection();
    });
  }
  if (currentStatus === "unknown") void checkConnection();
}

function stopTracking(): void {
  if (pollTimer !== null) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
  if (appStateSub !== null) {
    appStateSub.remove();
    appStateSub = null;
  }
}

/** Subscribes to connectivity changes. Returns the unsubscribe function. */
export function subscribeToNetwork(listener: (next: NetworkStatus) => void): () => void {
  listeners.add(listener);
  startTracking();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) stopTracking();
  };
}

/** React hook: the phone's current connectivity, kept fresh while mounted. */
export function useNetworkStatus(): NetworkStatus {
  const [status, setLocalStatus] = useState<NetworkStatus>(getNetworkStatus);

  useEffect(() => {
    setLocalStatus(getNetworkStatus());
    const unsubscribe = subscribeToNetwork(setLocalStatus);
    return unsubscribe;
  }, []);

  return status;
}

/** True only once the app has positively confirmed there is no connection. */
export function useIsOffline(): boolean {
  return useNetworkStatus() === "offline";
}
