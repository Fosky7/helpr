/**
 * Once-per-launch welcome bookkeeping.
 *
 * The app is allowed to show the welcome front door one time per cold launch
 * when nobody is signed in. As soon as the visitor makes a choice (signs in,
 * creates an account, or picks "Browse bills first") we remember it for the
 * rest of this launch so the welcome screen never pushes itself in again.
 */
import { hasBackend, isAppConnected } from "@/lib/backend";

let welcomeHandled = false;

/**
 * The backend connection answer, settled once per cold launch so no screen has
 * to ask again (or fall into a retry loop) while the app is open. It resolves
 * from the shared backend check, so a configured backend is simply connected.
 */
let launchConnected: boolean | null = null;

/** True once the shared backend check has answered for this launch. */
export function launchConnectionConnected(): boolean {
  if (launchConnected === null) {
    launchConnected = hasBackend ? isAppConnected() : false;
  }
  return launchConnected;
}

/** True once the welcome front door has been answered during this launch. */
export function wasWelcomeHandled(): boolean {
  return welcomeHandled;
}

/** Record that the welcome front door has been answered for this launch. */
export function markWelcomeHandled(): void {
  welcomeHandled = true;
}
