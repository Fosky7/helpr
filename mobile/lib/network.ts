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
import { backendUrl } from "@/lib/backend";

export type NetworkStatus = "online" | "offline" | "unknown";

const PROBE_TIMEOUT_MS = 6000;
// While connected a probe every 20s is plenty; once the phone is confirmed
// offline the probe runs more often so the banner clears promptly when the
// connection comes back.
const ONLINE_POLL_INTERVAL_MS = 20000;
const OFFLINE_POLL_INTERVAL_MS = 5000;

// The probe asks the same host the shared backend client was built on, so the
// connectivity banner and the shared connection check can never disagree. The
// URL is resolved at probe time so a configured backend is always asked.
const FALLBACK_PROBE_URL = "https://clients3.google.com/generate_204";

function probeUrl(): string {
  const base = backendUrl.replace(/\/+$/, "");
  return base.length > 0 ? `${base}/auth/v1/health` : FALLBACK_PROBE_URL;
}

let currentStatus: NetworkStatus = "unknown";
let inFlight: Promise<NetworkStatus> | null = null;
let pollTimer: ReturnType<typeof setTimeout> | null = null;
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
    await fetch(probeUrl(), {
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
export function checkConnection(force = false): Promise<NetworkStatus> {
  if (!force && inFlight) return inFlight;
  const probe = runProbe().finally(() => {
    if (inFlight === probe) inFlight = null;
  });
  inFlight = probe;
  return probe;
}

/** Lets any API call report what it just saw, without waiting for a probe. */
export function reportNetworkReachable(): void {
  setStatus("online");
}

/**
 * A caller saw something network-shaped. The connectivity probe has the final
 * say: only a probe that cannot reach anything at all declares the phone
 * offline, so a slow or refused request never raises the offline banner.
 */
export function reportNetworkFailure(): void {
  void checkConnection(true);
}

/** The shape of a failed read: a real connection loss, a refusal, or a fault. */
export type ReadFailure = "network" | "permission" | "server";

function errorText(error: unknown): string {
  if (!error) return "";
  if (typeof error === "string") return error;
  if (typeof error === "object") {
    const shape = error as {
      message?: unknown;
      details?: unknown;
      hint?: unknown;
      code?: unknown;
      name?: unknown;
    };
    return [shape.message, shape.details, shape.hint, shape.code, shape.name]
      .filter((part): part is string => typeof part === "string" && part.length > 0)
      .join(" ");
  }
  return String(error);
}

/** True when the database refused the read (row level security, permission). */
export function isPermissionFailure(error: unknown): boolean {
  const text = errorText(error).toLowerCase();
  if (!text) return false;
  return (
    text.includes("permission denied") ||
    text.includes("row-level security") ||
    text.includes("row level security") ||
    text.includes("42501") ||
    text.includes("not authorized") ||
    text.includes("insufficient privilege")
  );
}

/** True only for a genuine loss of connectivity, never for a refused read. */
export function isNetworkFailure(error: unknown): boolean {
  if (!error) return false;
  if (isPermissionFailure(error)) return false;
  if (error instanceof Error && error.name === "AbortError") return true;
  // A server-side status (5xx / 4xx) proves a network answered, so it is a
  // fault, not a connectivity loss.
  if (typeof error === "object" && error !== null) {
    const status = (error as { status?: unknown; code?: unknown }).status;
    if (typeof status === "number" && status > 0) return false;
  }
  const text = errorText(error).toLowerCase();
  const signs = [
    "failed to fetch",
    "network request failed",
    "networkerror",
    "network error",
    "fetch failed",
    "load failed",
    "econnrefused",
    "enotfound",
    "etimedout",
    "timed out",
    "timeout",
    "internet connection appears to be offline",
    "unable to resolve host",
    "socket hang up",
  ];
  return signs.some((sign) => text.includes(sign));
}

/** Sorts a failed read into the three cases the screens must treat apart. */
export function classifyFailure(error: unknown): ReadFailure {
  if (isNetworkFailure(error)) return "network";
  if (isPermissionFailure(error)) return "permission";
  return "server";
}

/**
 * Feeds what an API call just experienced back into connectivity tracking.
 *
 * Only the connectivity probe may declare the phone offline: a refused or
 * failed read (permission, RLS, server fault) proves nothing about the device's
 * connection. A network-shaped failure therefore asks for a fresh probe instead
 * of flipping the banner on by itself.
 */
export function reportFailure(error: unknown): void {
  if (isNetworkFailure(error)) {
    void checkConnection(true);
    return;
  }
  // Any other answer — a refusal, a server fault — means the network is there.
  setStatus("online");
}

/** A calm, user-facing description of a failed read. */
export function readErrorText(
  error: unknown,
  fallback = "Something went wrong. Check your connection and try again.",
): string {
  const kind = classifyFailure(error);
  if (kind === "network") {
    return "You appear to be offline. Check your connection and try again.";
  }
  if (kind === "permission") {
    return "We could not open this right now. Tap retry to load it again in a moment.";
  }
  return fallback;
}

function scheduleNextPoll(): void {
  if (pollTimer !== null) clearTimeout(pollTimer);
  const interval =
    currentStatus === "offline" ? OFFLINE_POLL_INTERVAL_MS : ONLINE_POLL_INTERVAL_MS;
  pollTimer = setTimeout(() => {
    pollTimer = null;
    void checkConnection(true).then(() => {
      if (listeners.size > 0) scheduleNextPoll();
    });
  }, interval);
}

function startTracking(): void {
  if (pollTimer === null) scheduleNextPoll();
  if (appStateSub === null) {
    appStateSub = AppState.addEventListener("change", (state) => {
      if (state === "active") void checkConnection();
    });
  }
  if (currentStatus === "unknown") void checkConnection();
}

function stopTracking(): void {
  if (pollTimer !== null) {
    clearTimeout(pollTimer);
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
